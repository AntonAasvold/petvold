/** Mandates for Autogiro through the API (ADR 0042, step 7d). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compose } from '../src/composition.ts';
import { createApp, validatorFor, type Principal } from '../src/index.ts';
import { writeAutogiroReport } from '@petvold/payments';
import { eventValidator } from '../src/events-contract.ts';

const NOW = '2026-12-01T10:00:00.000Z';

async function setup() {
  const inst = await compose({ databases: {}, engineVersion: 'test', clock: { now: () => NOW }, payments: { autogiro: { customerNumber: '123456', bankgiro: '9912346' } } });
  const tokens: Record<string, Principal> = {
    clerk: { subject: 'finance@example.test', roles: ['billing-clerk'], markets: ['SE'] },
    clerkDe: { subject: 'finance-de@example.test', roles: ['billing-clerk'], markets: ['DE'] },
    accountant: { subject: 'accountant@example.test', roles: ['accountant'], markets: ['SE'] },
    registrar: { subject: 'registrar@example.test', roles: ['party-registrar'], markets: ['SE'] },
  };
  const app = createApp({ ...inst.deps, auth: { authenticate: async (t) => (t ? (tokens[t] ?? null) : null) } });
  let key = 0;
  const call = async (method: string, path: string, token: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json', 'idempotency-key': `key-${String(++key).padStart(8, '0')}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    return { status: res.status, body: (res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text) as any, headers: res.headers };
  };
  const upload = async (path: string, token: string, content: string) => {
    const form = new FormData();
    form.set('file', new File([Buffer.from(content, 'latin1')], 'report.txt', { type: 'text/plain' }));
    const res = await app.request(path, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'idempotency-key': `key-${String(++key).padStart(8, '0')}` }, body: form });
    return { status: res.status, body: (await res.json()) as any };
  };
  return { call, inst, upload };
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

test('the file to Bankgirot through the API: a new mandate with the personal number, a draw, ISO 8859-1 and its checksum (ADR 0042, 7e)', async () => {
  const { call, inst } = await setup();
  const party = await call('POST', '/v1/parties', 'registrar', {
    kind: 'person', market: 'SE', givenName: 'Asa', familyName: 'Example', language: 'sv',
    identifiers: [{ type: 'personal-number', country: 'SE', value: '19800101-1231' }],
  });
  assert.equal(party.status, 201, JSON.stringify(party.body));
  const m = await call('POST', '/v1/mandates', 'clerk', mandate({ partyId: party.body.id }));
  assert.equal(m.status, 201);
  const made = await call('POST', '/v1/autogiro-files', 'clerk', {});
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.ok(validatorFor('AutogiroFile')(structuredClone(made.body)), JSON.stringify(validatorFor('AutogiroFile').errors));
  assert.deepEqual([made.body.mandateIds, made.body.erased], [[m.body.id], false]);
  const file = await call('GET', `/v1/autogiro-files/${made.body.id}/file`, 'clerk');
  assert.equal(file.status, 200);
  assert.match(file.headers.get('content-type')!, /iso-8859-1/);
  assert.match(file.body, /^04000991234600000000000000188327000009417628198001011231/m);
  assert.equal(file.headers.get('x-content-sha256'), made.body.sha256);
  assert.equal((await call('GET', `/v1/autogiro-files/${made.body.id}/file`, 'accountant')).status, 403, 'the file holds personal numbers');
  assert.equal((await call('POST', '/v1/autogiro-files', 'clerk', {})).status, 409, 'nothing waits');

  // The draws are listed; billing orders them (step 7e, next PR), here the service directly.
  await inst.deps.payments!.orderCollection({ sourceEventId: 'evt_1', invoiceId: 'inv_1', payerAccountId: 'bac_1', partyId: party.body.id, market: 'SE', currency: 'SEK', amount: 41_200, dueDate: '2026-12-26', reference: '202600000121' });
  const draws = await call('GET', '/v1/collections?payerAccountId=bac_1', 'accountant');
  assert.equal(draws.status, 200);
  assert.ok(validatorFor('Collection')(structuredClone(draws.body.items[0])), JSON.stringify(validatorFor('Collection').errors));
  assert.deepEqual([draws.body.items[0].status, draws.body.items[0].result.code], ['failed', 'no-mandate'], 'the mandate waits for Bankgirot');
});

test("Bankgirot's reports through the API: the mandate becomes active, the draw a payment, with events that follow the contract (ADR 0042, 7f)", async () => {
  const { call, inst, upload } = await setup();
  const m = await call('POST', '/v1/mandates', 'clerk', mandate());
  const payee = { customerNumber: '123456', bankgiro: '9912346' };
  const medavi = writeAutogiroReport(payee, { kind: 'mandate-notice', writtenOn: '2026-12-01', bankgiro: '9912346', notices: [{ payerNumber: m.body.payerNumber, infoCode: '04', commentCode: '32', actionDate: '2026-12-01' }] });
  const r = await upload('/v1/autogiro-reports', 'clerk', medavi);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.ok(validatorFor('AutogiroReport')(structuredClone(r.body)), JSON.stringify(validatorFor('AutogiroReport').errors));
  assert.equal((await call('GET', `/v1/mandates/${m.body.id}`, 'clerk')).body.status, 'active');
  assert.deepEqual([(await upload('/v1/autogiro-reports', 'clerk', medavi)).status], [200], 'read before');
  assert.equal((await upload('/v1/autogiro-reports', 'accountant', medavi)).status, 403, 'reading in needs payments:import');

  const d = await inst.deps.payments!.orderCollection({ sourceEventId: 'evt_1', invoiceId: 'inv_1', payerAccountId: 'bac_1', partyId: 'pty_anna', market: 'SE', currency: 'SEK', amount: 41_200, dueDate: '2026-12-26', reference: '202600000121' });
  const spec = writeAutogiroReport(payee, {
    kind: 'payment-specification', writtenOn: '2026-12-28', bankgiro: '9912346', refunds: [],
    collections: [{ payerNumber: m.body.payerNumber, paymentDate: d.paymentDate, amount: d.amount, reference: d.reference, status: '0' }],
  });
  const paid = await upload('/v1/autogiro-reports', 'clerk', spec);
  assert.deepEqual([paid.status, paid.body.outcome.collections.paid], [201, 1]);
  assert.equal((await call('GET', '/v1/collections?invoiceId=inv_1', 'clerk')).body.items[0].status, 'paid');
  assert.equal((await call('GET', '/v1/autogiro-reports', 'accountant')).body.items.length, 2);
  // The payer's bank refunds the draw: the payment is reversed, billing takes it back, accounting books it.
  const refund = writeAutogiroReport(payee, {
    kind: 'payment-specification', writtenOn: '2027-01-12', bankgiro: '9912346', collections: [],
    refunds: [{ payerNumber: m.body.payerNumber, originalPaymentDate: d.paymentDate, amount: d.amount, reference: d.reference, refundedOn: '2027-01-12', reasonCode: '02' }],
  });
  const back = await upload('/v1/autogiro-reports', 'clerk', refund);
  assert.equal(back.body.outcome.refunds[0].paymentId, paid.body.outcome.paymentIds[0]);
  const events = await inst.stores.payments.pendingEvents(20);
  while ((await inst.relay.tick()) > 0);
  assert.equal((await inst.stores.billing.reversal(paid.body.outcome.paymentIds[0]))?.amount, d.amount);
  // The events are public and follow asyncapi.yaml.
  const { toCloudEvent } = await import('@petvold/webhooks');
  for (const e of events) {
    const ce = toCloudEvent({ ...e } as never);
    if (!ce) continue;
    const v = eventValidator(e.type);
    assert.ok(v(ce), `${e.type}: ${JSON.stringify(v.errors)}`);
  }
});
