/** Mandates for Autogiro through the API (ADR 0042, step 7d). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compose } from '../src/composition.ts';
import { createApp, validatorFor, type Principal } from '../src/index.ts';

const NOW = '2026-12-01T10:00:00.000Z';

async function setup() {
  const inst = await compose({ databases: {}, engineVersion: 'test', clock: { now: () => NOW } });
  const tokens: Record<string, Principal> = {
    clerk: { subject: 'finance@example.test', roles: ['billing-clerk'], markets: ['SE'] },
    clerkDe: { subject: 'finance-de@example.test', roles: ['billing-clerk'], markets: ['DE'] },
    accountant: { subject: 'accountant@example.test', roles: ['accountant'], markets: ['SE'] },
  };
  const app = createApp({ ...inst.deps, auth: { authenticate: async (t) => (t ? (tokens[t] ?? null) : null) } });
  let key = 0;
  const call = async (method: string, path: string, token: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json', 'idempotency-key': `key-${String(++key).padStart(8, '0')}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, body: (await res.json()) as any };
  };
  return { call };
}

const mandate = (o: Record<string, unknown> = {}) => ({
  partyId: 'pty_anna',
  payerAccountId: 'bac_1',
  market: 'SE',
  scheme: 'autogiro',
  account: { clearing: '8327', account: '9417628' },
  source: 'paper',
  signedAt: '2026-11-30T15:00:00.000Z',
  ...o,
});

test('a mandate is registered, listed, read and cancelled through the API, masked and checked against the contract', async () => {
  const { call } = await setup();
  const res = await call('POST', '/v1/mandates', 'clerk', mandate());
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.ok(validatorFor('Mandate')(structuredClone(res.body)), JSON.stringify(validatorFor('Mandate').errors));
  assert.deepEqual([res.body.status, res.body.payerNumber, res.body.account.account], ['pending', '0000000000000018', '***7628']);
  const list = await call('GET', '/v1/mandates?partyId=pty_anna', 'accountant');
  assert.deepEqual(list.body.items.map((m: { id: string }) => m.id), [res.body.id]);
  assert.equal((await call('GET', `/v1/mandates/${res.body.id}`, 'clerk')).body.createdBy, 'finance@example.test');

  assert.equal((await call('POST', '/v1/mandates', 'clerk', mandate())).status, 409, 'one at a time per payer account');
  assert.equal((await call('POST', '/v1/mandates', 'accountant', mandate({ payerAccountId: 'bac_2' }))).status, 403, 'reading is not registering');
  assert.equal((await call('POST', '/v1/mandates', 'clerkDe', mandate({ payerAccountId: 'bac_2' }))).status, 403, 'outside the market');
  assert.equal((await call('GET', `/v1/mandates/${res.body.id}`, 'clerkDe')).status, 404);
  assert.equal((await call('POST', '/v1/mandates', 'clerk', mandate({ payerAccountId: 'bac_2', account: { clearing: '8327', account: '12' } }))).status, 422);
  assert.equal((await call('GET', '/v1/mandates', 'clerk')).status, 422, 'a party or a payer account');

  const early = await call('POST', `/v1/mandates/${res.body.id}/cancellations`, 'clerk', { reason: 'insurer-other', effectiveDate: '2026-12-10', note: 'Moving to invoices' });
  assert.equal(early.status, 422);
  const cancelled = await call('POST', `/v1/mandates/${res.body.id}/cancellations`, 'clerk', { reason: 'payer-request' });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
  assert.ok(validatorFor('Mandate')(structuredClone(cancelled.body)));
  assert.deepEqual([cancelled.body.status, cancelled.body.cancellation.effectiveDate], ['cancelled', '2026-12-01']);
  assert.equal((await call('POST', `/v1/mandates/${res.body.id}/cancellations`, 'clerk', { reason: 'payer-request' })).status, 409);
});
