/** Claims history, limits and deductible periods from the old system (ADR 0049, I3). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ClaimsService, type ImportHistoryInput } from '@petvold/claims-core';
import { InMemoryClaimsStore, InMemoryPolicyPort, SequentialIds, StaticRulesPort, fixtures } from '@petvold/claims-store-memory';

const { bellaPolicy, otitisClaim, RULES_SE_DOG, PRODUCT } = fixtures;

function setup() {
  const store = new InMemoryClaimsStore();
  const policies = Object.assign(new InMemoryPolicyPort([{ snapshot: bellaPolicy(), sysFrom: '2026-03-03T00:00:00Z' }]), {
    coverStart: async () => '2024-04-01',
  });
  const service = new ClaimsService({
    policies,
    rules: new StaticRulesPort({ [PRODUCT]: RULES_SE_DOG }, RULES_SE_DOG),
    store,
    clock: { now: () => '2026-07-01T10:00:00Z' },
    ids: new SequentialIds(),
    engineVersion: 'test',
  });
  return { store, service };
}

const history = (o: Partial<ImportHistoryInput> = {}): ImportHistoryInput => ({
  policyId: 'pol_bella',
  claimNo: 'GS-2026-0042',
  treatmentFrom: '2026-05-10',
  diagnosisCode: 'ORA-OTIT',
  currency: 'SEK',
  claimed: 400_000,
  paid: 150_000,
  outcome: 'partial',
  decidedOn: '2026-05-20',
  source: 'claim-history S-42',
  ...o,
});

test('a claim from the old system is history on the animal and the policy, not a decision', async () => {
  const { service } = setup();
  const entry = await service.importHistory(history(), 'migrator@example.test');
  assert.deepEqual([entry.animalId, entry.market, entry.claimNo, entry.importedBy], ['ani_bella', 'SE', 'GS-2026-0042', 'migrator@example.test']);
  assert.deepEqual((await service.claimHistory({ animalId: 'ani_bella' })).map((h) => h.id), [entry.id]);
  assert.deepEqual(await service.claimHistory({ policyId: 'pol_other' }), []);
  assert.match((await service.checkHistoryImport(history({ treatmentFrom: '2025-01-01', decidedOn: '2025-01-05' })))[0]!, /did not apply/);
  assert.match((await service.checkHistoryImport(history({ outcome: 'rejected' })))[0]!, /nothing paid/);
  assert.match((await service.checkHistoryImport(history({ currency: 'NOK' })))[0]!, /in SEK, not NOK/);
});

test('what the old system paid of the limit counts as consumed, so the limit is not paid twice', async () => {
  const { service } = setup();
  await service.importLimit({ policyId: 'pol_bella', policyYearStart: '2026-04-01', currency: 'SEK', amount: 5_900_000, source: 'limits L-1' }, 'migrator@example.test');
  const limits = await service.getLimits('pol_bella', '2026-06-01');
  assert.deepEqual([limits.consumed, limits.remaining], [5_900_000, 100_000]);
  const { claimNo: _n, ...claim } = otitisClaim({ id: 'clm_new', treatmentFrom: '2026-06-04', treatmentTo: '2026-06-04', receivedAt: '2026-06-04T12:00:00Z' });
  const result = await service.registerClaim(claim);
  const calc = result.decision?.assessment.calculation;
  assert.deepEqual([calc?.consumedBefore, calc?.payableBeforeLimit, result.decision?.payout, calc?.cappedByLimit], [5_900_000, 150_000, 100_000, true]);
  assert.match((await service.checkLimitImport({ policyId: 'pol_bella', policyYearStart: '2026-05-01', currency: 'SEK', amount: 1, source: 'x' }))[0]!, /not the first day of a term/);
  await assert.rejects(service.importLimit({ policyId: 'pol_bella', policyYearStart: '2026-04-01', currency: 'SEK', amount: 1, source: 'again' }, 'm'), /conflict|opening/);
});

test('an open deductible period from the old system spares the fixed deductible of a new claim in it', async () => {
  const { service, store } = setup();
  const opener = await service.importHistory(history(), 'migrator@example.test');
  assert.match((await service.checkPeriodImport({ policyId: 'pol_bella', openedBy: 'chx_none', diagnosisGroup: 'ora', validFrom: '2026-05-10', validTo: '2026-09-12' }))[0]!, /not in the claim history/);
  assert.match((await service.checkPeriodImport({ policyId: 'pol_bella', openedBy: opener.id, diagnosisGroup: 'teeth', validFrom: '2026-05-10', validTo: '2026-09-12' }))[0]!, /no diagnosis group 'teeth'/);
  const period = await service.importPeriod({ policyId: 'pol_bella', openedBy: opener.id, diagnosisGroup: 'ora', validFrom: '2026-05-10', validTo: '2026-09-12', fixed: 200_000 });
  assert.deepEqual([period.animalId, period.coverKey, period.openedByClaimId], ['ani_bella', 'pol_bella@2024-04-01', opener.id]);
  await assert.rejects(service.importPeriod({ policyId: 'pol_bella', openedBy: opener.id, diagnosisGroup: 'ora', validFrom: '2026-06-01', validTo: '2026-07-01' }), /clashes/);
  const { claimNo: _n, ...claim } = otitisClaim({ id: 'clm_in_period', treatmentFrom: '2026-06-04', treatmentTo: '2026-06-04', receivedAt: '2026-06-04T12:00:00Z' });
  const result = await service.registerClaim(claim);
  assert.equal(result.decision?.assessment.calculation?.deductibleFixed, 0, 'no new fixed deductible within the period');
  assert.equal(store.dump().periods.length, 1, 'the claim opens no period of its own');
});
