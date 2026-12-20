/** A customer portal bound to the signed-in customer (ADR 0048): scope, actor and stronger sign-in to write. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Principal } from '@petvold/api';
import { compose } from '../src/composition.ts';
import { seedSampleData } from '../src/seed.ts';
import { createApp, STEP_UP } from '../src/index.ts';
import { validatorFor } from '../src/contract.ts';

const tokens: Record<string, Principal> = {
  owner: { subject: 'portal', roles: ['customer-channel'], markets: ['SE'], partyId: 'pty_owner001', acr: 'bankid' },
  weak: { subject: 'portal', roles: ['customer-channel'], markets: ['SE'], partyId: 'pty_owner001', acr: 'password' },
  stranger: { subject: 'portal', roles: ['customer-channel'], markets: ['SE'], partyId: 'pty_stranger', acr: 'bankid' },
  noParty: { subject: 'portal', roles: ['customer-channel'], markets: ['SE'], policyIds: ['pol_bella'] },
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
