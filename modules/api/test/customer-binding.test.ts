/** A customer portal bound to the signed-in customer (ADR 0048): scope, actor and stronger sign-in to write. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Principal } from '@petvold/api';
import { compose } from '../src/composition.ts';
import { seedSampleData } from '../src/seed.ts';
import { createApp, STEP_UP } from '../src/index.ts';
import { validatorFor } from '../src/contract.ts';
import { fixtures } from '@petvold/claims-store-memory';

const tokens: Record<string, Principal> = {
  owner: { subject: 'portal', roles: ['customer-channel'], markets: ['SE'], partyId: 'pty_owner001', acr: 'bankid' },
  weak: { subject: 'portal', roles: ['customer-channel'], markets: ['SE'], partyId: 'pty_owner001', acr: 'password' },
  stranger: { subject: 'portal', roles: ['customer-channel'], markets: ['SE'], partyId: 'pty_stranger', acr: 'bankid' },
  noParty: { subject: 'portal', roles: ['customer-channel'], markets: ['SE'], policyIds: ['pol_bella'] },
  handler: { subject: 'handlaggare@example.test', roles: ['handler'], markets: ['SE'] },
};

async function setup(customerWriteAcr?: string[]) {
  const clock = { now: () => '2026-11-20T10:00:00.000Z' };
  const inst = await compose({ databases: {}, engineVersion: 'test', clock });
  await seedSampleData(inst, clock);
  const app = createApp({ ...inst.deps, auth: { authenticate: async (t) => (t ? (tokens[t] ?? null) : null) }, ...(customerWriteAcr ? { customerWriteAcr } : {}) });
  let n = 0;
  return async (method: string, path: string, token: string, body?: unknown): Promise<{ status: number; body: any }> => {
    const headers: Record<string, string> = { authorization: `Bearer ${token}`, ...(method === 'POST' ? { 'idempotency-key': `key-cust-${++n}`, 'content-type': 'application/json' } : {}) };
    const res = await app.request(path, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const json: any = await res.json().catch(() => null);
    return { status: res.status, body: json };
  };
}

test('Petvold finds the customer\'s policies from the party id, and the customer is the one who acts', async () => {
  const call = await setup();
  const me = await call('GET', '/v1/me', 'owner');
  assert.equal(me.status, 200);
  assert.equal(validatorFor('Me')(me.body), true, JSON.stringify(validatorFor('Me').errors));
  assert.equal(me.body.subject, 'customer:pty_owner001');
  assert.equal(me.body.via, 'portal');
  assert.equal(me.body.scope.partyId, 'pty_owner001');
  assert.ok(me.body.scope.policyIds.includes('pol_bella'));
  assert.ok(me.body.scope.writablePolicyIds.includes('pol_bella'));
  assert.equal((await call('GET', '/v1/policies/pol_bella', 'owner')).status, 200);
});

test('another customer does not find the policy at all, and a token without a party id is refused', async () => {
  const call = await setup();
  assert.equal((await call('GET', '/v1/policies/pol_bella', 'stranger')).status, 404);
  const me = await call('GET', '/v1/me', 'stranger');
  assert.deepEqual([me.body.scope.policyIds, me.body.scope.writablePolicyIds], [[], []]);
  const refused = await call('GET', '/v1/policies/pol_bella', 'noParty');
  assert.equal(refused.status, 403);
  assert.match(refused.body.detail, /party id/);
});

test('with a required sign-in level, a weaker sign-in may read but not write', async () => {
  const call = await setup(['bankid']);
  assert.equal((await call('GET', '/v1/policies/pol_bella', 'weak')).status, 200);
  const path = '/v1/claims/clm_none/decisions/1/review-requests';
  const weak = await call('POST', path, 'weak', { reason: 'I disagree' });
  assert.equal(weak.status, 403);
  assert.equal(weak.body.type, STEP_UP);
  assert.notEqual((await call('POST', path, 'owner', { reason: 'I disagree' })).status, 403, 'BankID passes the check');
});

test('without a required level, any sign-in may write', async () => {
  const call = await setup();
  assert.notEqual((await call('POST', '/v1/claims/clm_none/decisions/1/review-requests', 'weak', { reason: 'I disagree' })).status, 403);
});

/** A claim as the customer sends it: the otitis claim on Bella's policy, without the fields the server sets. */
function customerClaim(): Record<string, unknown> {
  const { receivedAt: _r, id: _i, claimNo: _n, ...claim } = fixtures.otitisClaim({ treatmentFrom: '2026-11-10', treatmentTo: '2026-11-10' });
  return claim;
}

test('the customer registers a claim on its own policy, always through the customer channel', async () => {
  const call = await setup(['bankid']);
  const made = await call('POST', '/v1/claims', 'owner', customerClaim());
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal(made.body.claim.channel, 'customer', 'the channel is the customer\'s even if the portal said clinic_direct');
  assert.equal(made.body.claim.clinicId, undefined);
  assert.equal((await call('GET', `/v1/claims/${made.body.claim.id}`, 'owner')).status, 200);
  assert.equal((await call('GET', `/v1/claims/${made.body.claim.id}`, 'stranger')).status, 404);
  assert.equal((await call('POST', '/v1/claims', 'stranger', customerClaim())).status, 403, 'not on someone else\'s policy');
  assert.equal((await call('POST', '/v1/claims', 'weak', customerClaim())).status, 403, 'not without the required sign-in');
});

test('the customer withdraws its claim before a decision, answers what was asked of it, and never corrects', async () => {
  const call = await setup();
  // A large invoice goes to a handler, so the claim stays undecided.
  const made = await call('POST', '/v1/claims', 'owner', { ...customerClaim(), lines: [{ id: 'l1', description: 'Surgery', category: 'surgery', amount: 4_500_000 }] });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const id = made.body.claim.id;
  assert.equal(made.body.decision ?? null, null, JSON.stringify(made.body.assessment?.mode));

  const toClinic = await call('POST', `/v1/claims/${id}/information-requests`, 'handler', { recipient: 'clinic', items: ['medical-record'], note: 'The journal, please' });
  assert.equal(toClinic.status, 201, JSON.stringify(toClinic.body));
  const answerClinic = await call('POST', `/v1/claims/${id}/information-requests/${toClinic.body.id}/answers`, 'owner', { note: 'Here it is' });
  assert.equal(answerClinic.status, 403, 'a request to the clinic is the clinic\'s to answer');
  const toCustomer = await call('POST', `/v1/claims/${id}/information-requests`, 'handler', { recipient: 'customer', items: ['itemised-invoice'], note: 'The receipt, please' });
  assert.equal(toCustomer.status, 201, JSON.stringify(toCustomer.body));
  const answered = await call('POST', `/v1/claims/${id}/information-requests/${toCustomer.body.id}/answers`, 'owner', { note: 'Uploaded' });
  assert.equal(answered.status, 201, JSON.stringify(answered.body));
  assert.equal(answered.body.closedBy, 'customer:pty_owner001');

  const corrected = await call('POST', `/v1/claims/${id}/corrections`, 'owner', { expectedRevision: 1, reason: 'Wrong date', changes: { treatmentTo: '2026-11-11' } });
  assert.equal(corrected.status, 403);
  const withdrawn = await call('POST', `/v1/claims/${id}/withdrawals`, 'owner', { reason: 'The dog was fine after all' });
  assert.equal(withdrawn.status, 201, JSON.stringify(withdrawn.body));
  assert.equal(withdrawn.body.closedBy, 'customer:pty_owner001');
});

test('the customer gives its own payee details, held like any new details, and nobody else\'s', async () => {
  const call = await setup();
  const details = { market: 'SE', method: 'se-bank', details: { clearing: '8327', account: '9417361' } };
  const own = await call('POST', '/v1/payees/pty_owner001/accounts', 'owner', details);
  assert.equal(own.status, 201, JSON.stringify(own.body));
  assert.equal(own.body.createdBy, 'customer:pty_owner001');
  assert.equal(own.body.details.account, '***7361', 'masked in the answer');
  assert.equal((await call('POST', '/v1/payees/pty_someone/accounts', 'owner', details)).status, 404);
  assert.equal((await call('POST', '/v1/clinics/clinic_001/accounts', 'owner', details)).status, 403);
});
