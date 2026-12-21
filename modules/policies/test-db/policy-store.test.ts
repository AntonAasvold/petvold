/** The shared PolicyStore suite against Postgres, as the service role policies_service. */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { PostgresPolicyStore } from '../src/postgres.ts';
import { PolicyService, type ProductOffer } from '../src/index.ts';
import { issued, ofr, policyStoreSuite } from '../test-suites/policy-store.ts';

const ownerUrl = process.env.TEST_DATABASE_URL;
const serviceUrl = process.env.POLICIES_TEST_DATABASE_URL;
if (!ownerUrl || !serviceUrl) throw new Error('TEST_DATABASE_URL or POLICIES_TEST_DATABASE_URL is missing. Copy .env.example to .env.');

const admin = new pg.Pool({ connectionString: ownerUrl, max: 1 });
const pool = new pg.Pool({ connectionString: serviceUrl, max: 4 });
after(async () => {
  await pool.end();
  await admin.end();
});
const clean = () => admin.query('truncate policies.offer_end, policies.offer, policies.application_decision, policies.application, policies.group_membership, policies.policy_group, policies.term_change, policies.proposal_decision, policies.proposal, policies.outbox, policies.policy_version, policies.term, policies.policy_transaction, policies.policy cascade');

policyStoreSuite('PostgresPolicyStore', async () => {
  await clean();
  return { store: new PostgresPolicyStore(pool) };
});

test('the database keeps terms and versions', async () => {
  await clean();
  const store = new PostgresPolicyStore(pool);
  const t = issued();
  await store.issue(t.policy, t.term, t.version, t.transaction, []);
  await assert.rejects(pool.query(`update policies.term set premium = 1`), /permission denied/);
  await assert.rejects(pool.query(`delete from policies.policy_version`), /permission denied/);
  await assert.rejects(pool.query(`update policies.policy_version set sys_to = sys_from`), /check/);
  await pool.query(`update policies.policy_version set sys_to = sys_from + interval '1 day'`);
  await assert.rejects(pool.query(`update policies.policy_version set sys_to = sys_from + interval '2 days'`), /Only the end of a version/);
});

test("an offer changes only to have its personal data erased, once (ADR 0047, O5)", async () => {
  await clean();
  const store = new PostgresPolicyStore(pool);
  const at = '2026-11-15T10:00:00.000Z';
  await store.addOffer(ofr('ofr_1'), []);
  await assert.rejects(pool.query(`update policies.offer set premium = 1`), /permission denied/);
  await assert.rejects(pool.query(`update policies.offer set recipient_name = 'Someone else'`), /never changes, except to be erased once/);
  await assert.rejects(
    pool.query(`update policies.offer set recipient_name = null, recipient_email = null, erasure_basis = 'retention', erasure_reason = 'r', erased_by = 'job', erased_at = now()`),
    /offer_erasure/,
    "the animal's name must go too",
  );
  await assert.rejects(
    pool.query(`update policies.offer set recipient_name = null, recipient_email = null, animal = animal - 'name' || '{"species":"cat"}', erasure_basis = 'retention', erasure_reason = 'r', erased_by = 'job', erased_at = now()`),
    /Only the erasure/,
  );
  await store.endOffer('ofr_1', { outcome: 'expired', endedBy: 'job', endedAt: at }, []);
  await store.eraseOffer('ofr_1', { basis: 'retention', reason: 'Retention ended', erasedBy: 'job', erasedAt: at }, []);
  await assert.rejects(pool.query(`update policies.offer set erasure_reason = 'Changed'`), /never changes, except to be erased once/);
});

test('an imported policy with a later term, a change and a cancellation is stored and read back (ADR 0049)', async () => {
  await clean();
  const vetCare = { code: 'vet_care' as const, annualLimit: 6_000_000, deductible: { fixed: 200_000, fixedPer: 'period' as const, periodDays: 125, variableBp: 2500 }, waitingPeriodDays: 30 };
  let n = 0;
  const service = new PolicyService({
    store: new PostgresPolicyStore(pool),
    products: {
      offer: async () => ({ product: 'SE-HUND', termMonths: 12, renewalLeadDays: 45, market: 'SE', currency: 'SEK', species: ['dog'], onSale: true, vetCareTermsFor: (c: { deductible?: string }) => ({ ...vetCare, deductibleOption: c.deductible ?? 'standard' }) }) as unknown as ProductOffer,
      versionOnSale: async () => 'SE-HUND@1',
    },
    animals: { get: async () => ({ market: 'SE', species: 'dog', birthDate: '2022-03-01' }) },
    parties: { marketOf: async () => 'SE' },
    clock: { now: () => '2026-12-20T10:00:00.000Z' },
    ids: { next: (p) => `${p}_imp${++n}` },
  });
  const p = await service.importPolicy(
    {
      market: 'SE',
      animalId: 'ani_imp',
      policyholderPartyId: 'pty_imp',
      inceptionDate: '2024-03-01',
      terms: [
        { startDate: '2025-03-01', endDate: '2026-03-01', productVersion: 'SE-HUND@1', premium: 400_000 },
        { startDate: '2026-03-01', endDate: '2027-03-01', productVersion: 'SE-HUND@1', premium: 420_000, changes: [{ from: '2026-06-01', vetCare: { deductible: 'high' }, premium: 380_000 }] },
      ],
      cancellation: { effectiveDate: '2026-09-01', reason: 'need-ceased' },
      source: 'policies F-1',
    },
    'migrator@example.test',
  );
  assert.deepEqual(p.versions.map((v) => [v.validFrom, v.validTo, v.status, v.changeNo ?? null]), [
    ['2025-03-01', '2026-03-01', 'active', null],
    ['2026-03-01', '2026-06-01', 'active', null],
    ['2026-06-01', '2026-09-01', 'active', 1],
    ['2026-09-01', '2027-03-01', 'cancelled', null],
  ]);
  assert.deepEqual(p.terms[1]!.changes?.map((c) => [c.from, c.deductibleOption]), [['2026-06-01', 'high']]);
  assert.deepEqual((await service.history(p.id)).transactions.map((t) => t.type), ['issue', 'renew', 'change', 'cancel']);
  // CI rolls the migrations back after the tests; a later term left behind would stop that.
  await clean();
});
