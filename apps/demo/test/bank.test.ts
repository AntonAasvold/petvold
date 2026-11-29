/** The fake bank: the customers' actions, the accounts, the checks B3, B4 and B8, and a payment from the button to Petvold. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.ts';
import { accounts, paymentsFor, type InvoiceToPay } from '../src/bank.ts';
import { bankChecks, type PetvoldMoney } from '../src/bank-checks.ts';
import type { CheckResult } from '../src/checks.ts';
import { verify } from '../src/signature.ts';
import { MemoryStore, type BankPayment, type StoredEvent } from '../src/store.ts';
import { T } from '../src/texts-sv.ts';
import { SECRET, event } from './helpers.ts';

const BANK_SECRET = `whsec_${Buffer.alloc(32, 'test-bank').toString('base64')}`;
const NOW = new Date('2026-11-30T12:00:00Z');
const LONG_AGO = '2026-11-30T11:00:00.000Z';
const JUST_NOW = '2026-11-30T11:59:30.000Z';
const INV: InvoiceToPay = { id: 'inv_1', partyId: 'pty_1', market: 'SE', currency: 'SEK', open: 41200, reference: '1234567897' };

let n = 0;
function ev(type: string, subject: string, data: Record<string, unknown>): StoredEvent {
  n++;
  const e = event({ id: `evt_${n}`, type: `petvold.${type}.v1`, subject, time: new Date(Date.parse('2026-11-30T08:00:00Z') + n * 60_000).toISOString(), sequence: String(n).padStart(20, '0'), data });
  return { id: e.id, seq: n, event: e, receivedAt: LONG_AGO, deliveries: 1, variants: 1 };
}

function sent(o: Partial<BankPayment> = {}): BankPayment {
  return { id: 'fb_1', partyId: 'pty_1', invoiceId: 'inv_1', kind: 'pay', market: 'SE', currency: 'SEK', amount: 41200, reference: '1234567897', bookedOn: '2026-11-30', sentAt: LONG_AGO, notificationId: 'fbn_1', answer: 200, ...o };
}

const payment = (o: Record<string, unknown> = {}) => ({ id: 'pay_1', providerRef: 'fb_1', amount: 41200, currency: 'SEK', provider: 'fake', ...o });
const payout = (o: Record<string, unknown> = {}) => ({ id: 'pyo_1', status: 'paid', amount: 5000, currency: 'SEK', partyId: 'pty_1', createdAt: LONG_AGO, steps: [{ status: 'paid', at: LONG_AGO }], ...o });
const money = (m: Partial<Record<keyof PetvoldMoney, unknown[]>> = {}) => ({ ok: true as const, value: { payments: [], received: [], payouts: [], ...m } as unknown as PetvoldMoney });

function check(id: 'B3' | 'B4' | 'B8', events: StoredEvent[], s: BankPayment[], petvold: ReturnType<typeof money> | { ok: false; status: number; message: string } | null = money()): CheckResult {
  return bankChecks({ events, sent: s, petvold, now: NOW, waitMs: 120_000 }).find((r) => r.id === id)!;
}
const codes = (r: CheckResult) => r.findings.map((f) => `${f.status}:${f.reason.code}`);

test('each action sends what its button says', () => {
  const amounts = (k: Parameters<typeof paymentsFor>[0]) => paymentsFor(k, INV).map((p) => [p.amount, p.reference]);
  assert.deepEqual(amounts('pay'), [[41200, '1234567897']]);
  assert.deepEqual(amounts('short'), [[20600, '1234567897']]);
  assert.deepEqual(amounts('over'), [[51200, '1234567897']]);
  assert.deepEqual(amounts('no-reference'), [[41200, null]]);
  assert.deepEqual(amounts('twice'), [
    [41200, '1234567897'],
    [41200, '1234567897'],
  ]);
});

test('an account is the start balance, less the payments Petvold took, plus the payouts', () => {
  const events = [ev('payout.paid', 'pyo_1', { payoutId: 'pyo_1', purpose: 'claim', partyId: 'pty_1', amount: 5000, currency: 'SEK' }), ev('payout.paid', 'pyo_2', { payoutId: 'pyo_2', purpose: 'claim', clinicId: 'clinic_001', amount: 7000, currency: 'SEK' })];
  const list = accounts(events, [sent(), sent({ id: 'fb_2', amount: 999, answer: 401 })], 1_000_000);
  const by = (owner: string) => list.find((a) => a.owner === owner)!;
  assert.equal(by('pty_1').balance, 1_000_000 - 41200 + 5000);
  assert.equal(by('pty_1').movements.length, 2, 'the refused payment never left');
  assert.equal(by('clinic_001').balance, 7000);
  assert.equal(by('insurer').balance, 41200 - 5000 - 7000);
  assert.equal(list[0]!.kind, 'insurer');
});

test('B4: an order paid out once with its amount holds; twice, another amount, or a failure does not', () => {
  const order = () => ev('claim.payout_ordered', 'clm_1', { claimId: 'clm_1', payoutOrderId: 'po_1', amount: 5000, currency: 'SEK' });
  const paid = (amount = 5000) => ev('payout.paid', 'pyo_1', { payoutId: 'pyo_1', purpose: 'claim', orderId: 'po_1', amount, currency: 'SEK' });
  assert.deepEqual(codes(check('B4', [order(), paid()], [])), []);
  assert.deepEqual(codes(check('B4', [order(), paid(), paid()], [])), ['fail:paid-twice']);
  assert.deepEqual(codes(check('B4', [order(), paid(4000)], [])), ['fail:paid-other-amount']);
  assert.deepEqual(codes(check('B4', [order()], [])), ['waiting:not-paid-yet']);
  assert.deepEqual(codes(check('B4', [order(), ev('payout.failed', 'pyo_1', { orderId: 'po_1' })], [])), ['fail:payout-failed']);
});

test('B3: a payment the bank sent reaches Petvold, its billing and its events, and pays the invoice', () => {
  const succeeded = () => ev('payment.succeeded', 'pay_1', { paymentId: 'pay_1', amount: 41200, currency: 'SEK' });
  const paid = () => ev('invoice.paid', 'inv_1', { invoiceId: 'inv_1' });
  const all = money({ payments: [payment()], received: [{ paymentId: 'pay_1' }] });
  assert.deepEqual(codes(check('B3', [succeeded(), paid()], [sent()], all)), []);
  assert.deepEqual(codes(check('B3', [succeeded()], [sent()], all)), ['fail:invoice-not-paid']);
  // Half the amount does not pay the invoice, and is not expected to.
  assert.deepEqual(codes(check('B3', [succeeded()], [sent({ kind: 'short', amount: 20600 })], money({ payments: [payment({ amount: 20600 })], received: [{ paymentId: 'pay_1' }] }))), []);
  assert.deepEqual(codes(check('B3', [succeeded()], [sent()], money({ payments: [payment()] }))), ['fail:not-in-billing']);
  assert.deepEqual(codes(check('B3', [], [sent({ sentAt: JUST_NOW })], money())), ['waiting:payment-missing']);
  assert.deepEqual(codes(check('B3', [], [sent({ answer: 401 })], money())), ['fail:refused']);
  assert.deepEqual(codes(check('B3', [], [sent({ answer: null })], money())), ['fail:no-answer']);
});

test('B8: the bank and Petvold agree on payments and payouts', () => {
  const paid = (amount = 5000) => ev('payout.paid', 'pyo_1', { payoutId: 'pyo_1', purpose: 'claim', partyId: 'pty_1', amount, currency: 'SEK' });
  assert.deepEqual(codes(check('B8', [paid()], [sent()], money({ payments: [payment()], payouts: [payout()] }))), []);
  assert.deepEqual(codes(check('B8', [], [sent()], money({ payments: [payment({ amount: 41000 })] }))), ['fail:payment-amount-differs']);
  assert.deepEqual(codes(check('B8', [paid(4000)], [], money({ payouts: [payout()] }))), ['fail:payout-amount-differs']);
  assert.deepEqual(codes(check('B8', [], [], money({ payouts: [payout()] }))), ['fail:payout-not-in-bank']);
  assert.deepEqual(codes(check('B8', [paid()], [], money())), ['fail:payout-unknown-in-petvold']);
  assert.deepEqual(codes(check('B8', [paid()], [], { ok: false, status: 0, message: 'down' })), ['waiting:petvold-unreachable']);
});

test('a button pays through the fake adapter, signed, and the bank keeps what it sent', async () => {
  const notifications: { headers: Record<string, string>; body: string }[] = [];
  const invoice = { id: 'inv_1', number: 'SE-2026-000001', partyId: 'pty_1', market: 'SE', currency: 'SEK', open: 41200, total: 41200, dueDate: '2026-12-31', status: 'open', reference: { type: 'ocr', value: '1234567897' } };
  const fetch = (async (url: string, init: RequestInit) => {
    const u = new URL(url);
    if (u.pathname === '/provider-notifications/fake') {
      notifications.push({ headers: init.headers as Record<string, string>, body: String(init.body) });
      return new Response('{"received":1,"duplicates":0}', { status: 200 });
    }
    if (u.pathname === '/v1/invoices/inv_1') return new Response(JSON.stringify(invoice), { status: 200 });
    if (u.pathname === '/v1/invoices/inv_2') return new Response(JSON.stringify({ ...invoice, id: 'inv_2', open: 0 }), { status: 200 });
    if (u.pathname === '/v1/invoices') return new Response(JSON.stringify({ items: u.search.includes('status=open') ? [invoice] : [] }), { status: 200 });
    return new Response(JSON.stringify({ items: [] }), { status: 200 });
  }) as unknown as typeof globalThis.fetch;
  const store = new MemoryStore();
  const app = createApp({
    store,
    secret: () => SECRET,
    status: () => ({ state: 'ready' }),
    now: () => NOW,
    basePath: '/demo',
    backofficeUrl: 'https://bo.example',
    css: '',
    readApi: { baseUrl: 'http://petvold.test', token: 'dev-all', fetch },
    bank: { api: { baseUrl: 'http://petvold.test', secret: BANK_SECRET, fetch }, startBalance: 1_000_000 },
  });
  const page = await (await app.request('/bank')).text();
  assert.ok(page.includes('SE-2026-000001') && page.includes(T.kinds.twice!));

  const res = await app.request('/bank/pay', { method: 'POST', body: new URLSearchParams({ invoiceId: 'inv_1', kind: 'twice' }) });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/demo/bank');
  const [note] = notifications;
  const body = JSON.parse(note!.body);
  assert.equal(body.schema, 'petvold-fake-bank.v1');
  assert.deepEqual(body.payments.map((p: { amount: number; reference: string; bookedOn: string }) => [p.amount, p.reference, p.bookedOn]), [
    [41200, '1234567897', '2026-11-30'],
    [41200, '1234567897', '2026-11-30'],
  ]);
  const h = note!.headers;
  assert.equal(verify(BANK_SECRET, { id: h['webhook-id'], timestamp: h['webhook-timestamp'], signature: h['webhook-signature'] }, note!.body, NOW.getTime() / 1000), null);
  const kept = await store.bankPayments();
  assert.deepEqual(kept.map((p) => [p.kind, p.answer, p.partyId]), [
    ['twice', 200, 'pty_1'],
    ['twice', 200, 'pty_1'],
  ]);
  // The customer's page shows the account in the bank.
  const party = await (await app.request('/parties/pty_1')).text();
  assert.ok(party.includes(T.bankAccount));
  assert.ok(party.replaceAll(/\s/g, ' ').includes('9 176,00 kr'), 'ten thousand less two payments');

  assert.equal((await app.request('/bank/pay', { method: 'POST', body: new URLSearchParams({ invoiceId: 'inv_2', kind: 'pay' }) })).status, 409);
  assert.equal((await app.request('/bank/pay', { method: 'POST', body: new URLSearchParams({ invoiceId: 'inv_1', kind: 'steal' }) })).status, 400);
});

test('automatic mode pays what is due once, leaves out the same share every time, and a run starts from a button', async () => {
  const { dueToPay, skipped } = await import('../src/bank.ts');
  const many = Array.from({ length: 200 }, (_, i) => ({ id: `inv_${i}`, dueDate: '2026-11-30', open: 100 }));
  const left = many.filter((i) => skipped(i.id, 25)).length;
  assert.ok(left > 25 && left < 75, `${left} of 200 left out at 25 %`);
  assert.deepEqual(many.filter((i) => skipped(i.id, 25)), many.filter((i) => skipped(i.id, 25)));
  assert.equal(dueToPay(many, [], '2026-11-30', 0).length, 200);
  assert.equal(dueToPay(many, [], '2026-11-29', 0).length, 0, 'not before the due date');
  assert.equal(dueToPay(many.slice(0, 1), [sent({ invoiceId: 'inv_0' })], '2026-11-30', 0).length, 0, 'the bank paid it already');

  const calls: { path: string; auth: string; body: string }[] = [];
  const due = { id: 'inv_1', number: 'SE-2026-000001', partyId: 'pty_1', market: 'SE', currency: 'SEK', open: 41200, total: 41200, dueDate: '2026-11-30', status: 'open', reference: { type: 'ocr', value: '1234567897' } };
  const fetch = (async (url: string, init: RequestInit) => {
    const u = new URL(url);
    calls.push({ path: u.pathname, auth: String((init.headers as Record<string, string>).authorization ?? ''), body: String(init.body ?? '') });
    if (u.pathname === '/v1/invoices') return new Response(JSON.stringify({ items: u.search.includes('status=open') ? [due] : [] }), { status: 200 });
    if (u.pathname === '/v1/jobs/billing.invoicing/runs') return new Response(JSON.stringify({ status: 'succeeded', result: { checked: 12, invoiced: 3, invoiceIds: ['inv_9'] } }), { status: 201 });
    if (u.pathname === '/provider-notifications/fake') return new Response('{}', { status: 200 });
    return new Response(JSON.stringify({ items: [] }), { status: 200 });
  }) as unknown as typeof globalThis.fetch;
  const store = new MemoryStore();
  const app = createApp({
    store,
    secret: () => SECRET,
    status: () => ({ state: 'ready' }),
    now: () => NOW,
    basePath: '/demo',
    backofficeUrl: 'https://bo.example',
    css: '',
    readApi: { baseUrl: 'http://petvold.test', token: 'dev-all', fetch },
    bank: { api: { baseUrl: 'http://petvold.test', secret: BANK_SECRET, fetch }, startBalance: 1_000_000, operations: { baseUrl: 'http://petvold.test', token: 'dev-operations', fetch } },
  });
  assert.equal(await app.autoPay(), 0, 'off until turned on');
  await app.request('/bank/auto', { method: 'POST', body: new URLSearchParams({ enabled: 'on', skipPercent: '0' }) });
  assert.equal(await app.autoPay(), 1);
  assert.equal(await app.autoPay(), 0, 'once');
  assert.deepEqual((await store.bankPayments()).map((p) => [p.invoiceId, p.kind, p.amount]), [['inv_1', 'pay', 41200]]);

  const ran = await app.request('/bank/jobs', { method: 'POST', body: new URLSearchParams({ job: 'billing.invoicing', market: 'SE' }) });
  assert.equal(ran.status, 303);
  const run = calls.find((x) => x.path === '/v1/jobs/billing.invoicing/runs')!;
  assert.equal(run.auth, 'Bearer dev-operations');
  assert.deepEqual(JSON.parse(run.body), { market: 'SE' });
  const page = await (await app.request(ran.headers.get('location')!.replace('/demo', ''))).text();
  assert.ok(page.includes(T.jobs['billing.invoicing']!) && page.includes('checked 12, invoiced 3') && page.includes(T.jobStatus.succeeded!));
  assert.equal((await app.request('/bank/jobs', { method: 'POST', body: new URLSearchParams({ job: 'parties.retention' }) })).status, 400);
});
