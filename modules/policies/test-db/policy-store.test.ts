/** The shared PolicyStore suite against Postgres, as the service role policies_service. */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { PostgresPolicyStore } from '../src/postgres.ts';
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
