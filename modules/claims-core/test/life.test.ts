/** Life claims (ADR 0043): the animal died or was put down, and the life cover is claimed. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ClaimsService, assess, explainDecision, lifeValueBp, validateClaim, type Claim, type PolicySnapshot } from '@petvold/claims-core';
import { FixedClock, InMemoryClaimsStore, InMemoryPolicyPort, SequentialIds, StaticRulesPort, fixtures } from '@petvold/claims-store-memory';

const { bellaPolicy, otitisClaim, RULES_SE_DOG, PRODUCT } = fixtures;

const LIFE = {
  sum: 1_000_000,
  coverFrom: '2026-04-01',
  coverTo: '2027-04-01',
  waitingPeriodDays: 30,
  valueByAge: [
    { fromYears: 0, bp: 10_000 },
    { fromYears: 6, bp: 7_500 },
    { fromYears: 8, bp: 5_000 },
  ],
};

/** Bella, born 14 March 2019, died on 11 November 2026 aged 7. */
function lifeClaim(o: Partial<Claim> = {}): Claim {
  return {
    id: 'clm_life_1',
    claimNo: 'S-2026-000901',
    policyId: 'pol_bella',
    animalId: 'ani_bella',
    market: 'SE',
    currency: 'SEK',
    channel: 'customer',
    treatmentFrom: '2026-11-11',
    treatmentTo: '2026-11-11',
    diagnosisCode: 'GI-ENTERIT',
    lines: [],
    kind: 'life',
    life: { cause: 'illness', euthanized: false, vetStatement: false },
    receivedAt: '2026-11-12T09:00:00Z',
    ...o,
  };
}

const input = (claim: Claim, policy: PolicySnapshot | null = bellaPolicy({ life: LIFE })) => ({ claim, policy, rules: RULES_SE_DOG, openDeductiblePeriod: null, consumedBefore: 5_000_000 });
const statuses = (a: ReturnType<typeof assess>) => Object.fromEntries(a.rules.map((r) => [r.code, `${r.status}:${r.reason}`]));

test('a life claim pays the sum times the share for the age, with no deductible and no annual limit', () => {
  const a = assess(input(lifeClaim()));
  // 7 years: 75 % of 10 000 kr. The vet care limit, almost used up, does not matter.
  assert.deepEqual([a.calculation?.payout, a.calculation?.life, a.proposedOutcome, a.mode], [750_000, { sum: 1_000_000, ageYears: 7, valueBp: 7_500 }, 'partial', 'auto']);
  assert.deepEqual([a.calculation?.deductibleFixed, a.calculation?.billed, a.calculation?.consumedBefore], [0, 0, 0]);
  assert.equal(statuses(a).COVERAGE, 'pass:coverage.life_ok');
  assert.deepEqual([lifeValueBp(LIFE.valueByAge, 5), lifeValueBp(LIFE.valueByAge, 8), lifeValueBp(LIFE.valueByAge, 12)], [10_000, 5_000, 5_000]);
});

test('no life cover, a day outside it, or an illness within the waiting period is rejected; an accident is not waited for', () => {
  assert.equal(statuses(assess(input(lifeClaim(), bellaPolicy()))).COVERAGE, 'fail:coverage.life_missing');
  const after = assess(input(lifeClaim(), bellaPolicy({ life: { ...LIFE, coverTo: '2026-11-11' } })));
  assert.deepEqual([statuses(after).COVERAGE, after.proposedOutcome], ['fail:coverage.life_ended', 'rejected']);
  const early = bellaPolicy({ life: { ...LIFE, coverFrom: '2026-10-20' } });
  assert.deepEqual([statuses(assess(input(lifeClaim(), early))).WAITING_PERIOD, assess(input(lifeClaim(), early)).proposedOutcome], ['fail:waiting.within', 'rejected']);
  const accident = assess(input(lifeClaim({ life: { cause: 'accident', euthanized: false, vetStatement: false } }), early));
  assert.deepEqual([statuses(accident).WAITING_PERIOD, accident.calculation?.payout], ['pass:waiting.accident', 750_000]);
});

test('euthanasia needs a vet statement, or a person decides; an excluded condition is excluded for life too', () => {
  const without = assess(input(lifeClaim({ life: { cause: 'illness', euthanized: true, vetStatement: false } })));
  assert.deepEqual([statuses(without).VET_STATEMENT, without.mode], ['review:vet_statement.missing', 'manual']);
  const withIt = assess(input(lifeClaim({ life: { cause: 'illness', euthanized: true, vetStatement: true } })));
  assert.deepEqual([statuses(withIt).VET_STATEMENT, withIt.mode], ['pass:vet_statement.attached', 'auto']);
  const excluded = assess(input(lifeClaim({ diagnosisCode: 'ORT-HALTA-HB-H' })));
  assert.deepEqual([statuses(excluded).RIDER, excluded.proposedOutcome], ['fail:rider.excluded', 'rejected']);
});

test('a life claim has one date, its facts and no invoice lines; a vet care claim has no life facts', () => {
  assert.throws(() => validateClaim(lifeClaim({ treatmentTo: '2026-11-12' })), /one date/);
  assert.throws(() => validateClaim(lifeClaim({ life: undefined })), /needs life/);
  assert.throws(() => validateClaim(lifeClaim({ lines: otitisClaim().lines })), /no invoice lines/);
  assert.throws(() => validateClaim(otitisClaim({ life: { cause: 'illness', euthanized: false, vetStatement: false } })), /only for a life claim/);
});

test('a life claim is settled, ordered for payout and explained, and uses nothing of the vet care limit', async () => {
  const store = new InMemoryClaimsStore();
  const service = new ClaimsService({
    policies: new InMemoryPolicyPort([{ snapshot: bellaPolicy({ life: LIFE }), sysFrom: '2026-03-03T00:00:00Z' }]),
    rules: new StaticRulesPort({ [PRODUCT]: RULES_SE_DOG }, RULES_SE_DOG),
    store,
    clock: new FixedClock('2026-11-12T10:00:00Z'),
    ids: new SequentialIds(),
    engineVersion: 'test',
  });
  const { id: _id, claimNo: _no, ...registered } = lifeClaim();
  const r = await service.registerClaim(registered);
  assert.equal(r.decision?.payout, 750_000);
  assert.deepEqual((await store.pendingEvents(10)).map((e) => e.event.type), ['claim.registered', 'claim.decided', 'claim.payout_ordered']);
  for (const j of store.dump().journals) assert.equal(j.lines.reduce((s, l) => s + l.amount, 0), 0, `journal ${j.id} does not balance`);
  assert.equal((await service.getLimits('pol_bella', '2026-11-12')).consumed, 0, 'the vet care limit is untouched');
  const explained = explainDecision(r.decision!, { evidence: null, isLatest: true, reviewRequests: [] });
  assert.deepEqual(
    explained.steps.map((s) => [s.step, s.amount]),
    [
      ['life_sum', 1_000_000],
      ['life_value', -250_000],
      ['payout', 750_000],
    ],
  );
});

test('a raised sum has its own waiting period: an illness within it gets the sum before; an accident the new sum', () => {
  const raised = bellaPolicy({ life: { ...LIFE, sum: 2_000_000, raises: [{ from: '2026-10-20', previousSum: 1_000_000 }] } });
  const within = assess(input(lifeClaim(), raised));
  assert.deepEqual([statuses(within).WAITING_PERIOD, within.calculation?.life?.sum, within.calculation?.payout], ['pass:waiting.raised', 1_000_000, 750_000]);
  const accident = assess(input(lifeClaim({ life: { cause: 'accident', euthanized: false, vetStatement: false } }), raised));
  assert.equal(accident.calculation?.payout, 1_500_000);
  const after = assess(input(lifeClaim({ treatmentFrom: '2026-11-25', treatmentTo: '2026-11-25' }), raised));
  assert.deepEqual([statuses(after).WAITING_PERIOD, after.calculation?.payout], ['pass:waiting.passed', 1_500_000]);
});
