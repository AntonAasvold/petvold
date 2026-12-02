/** The deductible period and the annual limit at the term's boundary (ADR 0044, T1 and T2). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ClaimsService, assess } from '@petvold/claims-core';
import { FixedClock, InMemoryClaimsStore, InMemoryPolicyPort, SequentialIds, StaticRulesPort, fixtures } from '@petvold/claims-store-memory';

const { bellaPolicy, otitisClaim, RULES_SE_DOG, PRODUCT } = fixtures;

const statusOf = (a: ReturnType<typeof assess>, code: string) => a.rules.find((r) => r.code === code)!;

test('a treatment past the version ends goes to a person, unless the cover goes on without a break (T2)', () => {
  // Bella's version ends on 1 April 2027; the treatment goes from 28 March to 3 April.
  const claim = otitisClaim({ treatmentFrom: '2027-03-28', treatmentTo: '2027-04-03', receivedAt: '2027-04-04T09:00:00Z' });
  const input = { claim, policy: bellaPolicy(), rules: RULES_SE_DOG, openDeductiblePeriod: null, consumedBefore: 0 };
  assert.deepEqual([statusOf(assess(input), 'POLICY_ACTIVE').status, statusOf(assess(input), 'POLICY_ACTIVE').reason], ['review', 'policy.ends_during_treatment']);
  const renewed = assess({ ...input, coveredThroughTreatment: true });
  assert.deepEqual([statusOf(renewed, 'POLICY_ACTIVE').status, statusOf(renewed, 'POLICY_ACTIVE').reason], ['pass', 'policy.continues_during_treatment']);
  assert.equal(renewed.mode, 'auto', 'no person needed');
  assert.equal(statusOf(assess({ ...input, coveredThroughTreatment: false }), 'POLICY_ACTIVE').status, 'review');
});

/** Bella's policy, where the cover starts again on 15 August 2026: a new owner took it over. */
function setup() {
  const store = new InMemoryClaimsStore();
  const policies = Object.assign(new InMemoryPolicyPort([{ snapshot: bellaPolicy(), sysFrom: '2026-03-03T00:00:00Z' }]), {
    coverStart: async (_policyId: string, onDate: string) => (onDate < '2026-08-15' ? '2026-04-01' : '2026-08-15'),
  });
  let now = '2026-07-01T10:00:00Z';
  const service = new ClaimsService({
    policies,
    rules: new StaticRulesPort({ [PRODUCT]: RULES_SE_DOG }, RULES_SE_DOG),
    store,
    clock: { now: () => now },
    ids: new SequentialIds(),
    engineVersion: 'test',
  });
  return { store, service, at: (t: string) => (now = t) };
}

const register = (service: ClaimsService, treatment: string, id: string) => {
  const { claimNo: _n, ...c } = otitisClaim({ id, treatmentFrom: treatment, treatmentTo: treatment, receivedAt: `${treatment}T12:00:00Z` });
  return service.registerClaim(c);
};

test('the deductible period goes on in the same stretch of cover, but not after a new owner took the policy (T1)', async () => {
  const { store, service, at } = setup();
  at('2026-06-04T12:00:00Z');
  const first = await register(service, '2026-06-04', 'clm_a');
  assert.equal(first.decision?.assessment.calculation?.deductibleFixed, 200_000);
  assert.equal(store.dump().periods[0]!.coverKey, 'pol_bella@2026-04-01');
  // In the same stretch, within the 125 days: no fixed deductible.
  at('2026-07-20T12:00:00Z');
  const second = await register(service, '2026-07-20', 'clm_b');
  assert.equal(second.decision?.assessment.calculation?.deductibleFixed, 0);
  // After the new owner, still within the 125 days: a new period and a new fixed deductible.
  at('2026-09-01T12:00:00Z');
  const third = await register(service, '2026-09-01', 'clm_c');
  assert.equal(third.decision?.assessment.calculation?.deductibleFixed, 200_000);
  assert.deepEqual(store.dump().periods.map((p) => p.coverKey), ['pol_bella@2026-04-01', 'pol_bella@2026-08-15'], 'two periods that overlap in time');
});

test('a period from before ADR 0044 has no stretch of cover and still counts', async () => {
  const { store, service, at } = setup();
  at('2026-06-04T12:00:00Z');
  await register(service, '2026-06-04', 'clm_a');
  // As a period stored before ADR 0044: without a stretch of cover.
  (store as unknown as { periods: { coverKey?: string }[] }).periods.forEach((p) => delete p.coverKey);
  at('2026-09-01T12:00:00Z');
  const later = await register(service, '2026-09-01', 'clm_c');
  assert.equal(later.decision?.assessment.calculation?.deductibleFixed, 0);
});
