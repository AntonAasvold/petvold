/** Bankgirot's reports read in (ADR 0042, step 7f): mandates, draws and their events. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryPaymentsStore, PaymentsError, PaymentsService, writeAutogiroReport, type AutogiroReport } from '../src/index.ts';

const PAYEE = { customerNumber: '123456', bankgiro: '9912346' };
const now = '2026-12-02T10:00:00.000Z';

async function setup() {
  let n = 0;
  const store = new InMemoryPaymentsStore();
  const service = new PaymentsService({ store, providers: [], clock: { now: () => now }, ids: { next: (prefix) => `${prefix}_${++n}` }, autogiro: PAYEE, personalNumbers: { personalNumberOf: async () => '198001011231' } });
  const register = (payerAccountId: string) =>
    service.registerMandate({ partyId: 'pty_anna', payerAccountId, market: 'SE', scheme: 'autogiro', account: { clearing: '8327', account: '9417628' }, source: 'paper', signedAt: '2026-12-01T09:00:00.000Z' }, 'clerk');
  return { store, service, register };
}

const read = (service: PaymentsService, r: AutogiroReport) => service.importAutogiroReport(writeAutogiroReport(PAYEE, r), 'bank-file-job');
const notice = (payerNumber: string, infoCode: string, commentCode: string) => ({ payerNumber, infoCode, commentCode, actionDate: '2026-12-02' });

test('the mandate notification: approved, rejected and cancelled by the payer, each with its event', async () => {
  const { store, service, register } = await setup();
  const [a, b, c] = [await register('bac_1'), await register('bac_2'), await register('bac_3')];
  const r = await read(service, { kind: 'mandate-notice', writtenOn: '2026-12-02', bankgiro: '9912346', notices: [notice(a.payerNumber, '04', '32'), notice(b.payerNumber, '04', '23'), notice(c.payerNumber, '04', '32'), notice('0000000000009998', '04', '32')] });
  assert.deepEqual([r.duplicate, r.outcome.mandates], [false, { activated: 2, rejected: 1, cancelled: 0, unknown: 1 }]);
  assert.deepEqual([(await service.mandate(a.id)).status, (await service.mandate(b.id)).status, (await service.mandate(b.id)).statusCode], ['active', 'rejected', '04/23']);
  // Later the payer cancels at the bank.
  await read(service, { kind: 'mandate-notice', writtenOn: '2026-12-03', bankgiro: '9912346', notices: [notice(c.payerNumber, '46', '02')] });
  assert.equal((await service.mandate(c.id)).status, 'cancelled');
  const events = (await store.pendingEvents(50)).map((e) => [e.type, e.mandateId, e.data.status ?? e.data.payerNumber]);
  assert.deepEqual(events, [
    ['mandate.activated', a.id, a.payerNumber],
    ['mandate.ended', b.id, 'rejected'],
    ['mandate.activated', c.id, c.payerNumber],
    ['mandate.ended', c.id, 'cancelled'],
  ]);
});

test('the payment specification: paid draws become payments with the OCR, the others fail or wait; a report is read once', async () => {
  const { store, service, register } = await setup();
  const m = await register('bac_1');
  await read(service, { kind: 'mandate-notice', writtenOn: '2026-12-02', bankgiro: '9912346', notices: [notice(m.payerNumber, '04', '32')] });
  const order = (invoiceId: string, reference: string) => service.orderCollection({ sourceEventId: `e_${invoiceId}`, invoiceId, payerAccountId: 'bac_1', partyId: 'pty_anna', market: 'SE', currency: 'SEK', amount: 41_200, dueDate: '2026-12-28', reference });
  const [paid, poor, again] = [await order('inv_1', '202600000121'), await order('inv_2', '202600000139'), await order('inv_3', '202600000147')];
  const spec: AutogiroReport = {
    kind: 'payment-specification',
    writtenOn: '2026-12-28',
    bankgiro: '9912346',
    collections: [
      { payerNumber: m.payerNumber, paymentDate: '2026-12-28', amount: 41_200, reference: paid.reference, status: '0' },
      { payerNumber: m.payerNumber, paymentDate: '2026-12-28', amount: 41_200, reference: poor.reference, status: '1' },
      { payerNumber: m.payerNumber, paymentDate: '2026-12-28', amount: 41_200, reference: again.reference, status: '9' },
    ],
    refunds: [{ payerNumber: m.payerNumber, originalPaymentDate: '2026-11-28', amount: 10_000, reference: '202600000105', refundedOn: '2026-12-15', reasonCode: '02' }],
  };
  const r = await read(service, spec);
  assert.deepEqual([r.outcome.collections, r.outcome.paymentIds.length, r.outcome.refunds.length], [{ paid: 1, failed: 1, retrying: 1, unknown: 0 }, 1, 1]);
  const draws = await service.collections({ payerAccountId: 'bac_1' });
  assert.deepEqual(draws.map((d) => [d.status, d.result?.code]), [['paid', undefined], ['failed', 'status-1'], ['retrying', 'status-9']]);
  const payment = await service.payment(r.outcome.paymentIds[0]!);
  assert.deepEqual([payment.provider, payment.reference, payment.amount, payment.bookedOn], ['autogiro', '202600000121', 41_200, '2026-12-28']);
  const types = (await store.pendingEvents(50)).map((e) => e.type);
  assert.deepEqual(types.slice(-2), ['payment.succeeded', 'collection.failed']);
  // The same report again changes nothing.
  const twice = await read(service, spec);
  assert.deepEqual([twice.duplicate, twice.id], [true, r.id]);
  assert.equal((await store.pendingEvents(50)).length, types.length);
  // The draw checked again goes through on a later day.
  const later = await read(service, { ...spec, writtenOn: '2026-12-29', collections: [{ ...spec.collections[2]!, status: '0' }], refunds: [] });
  assert.equal(later.outcome.collections.paid, 1);
  assert.equal((await service.collections({ invoiceId: 'inv_3' }))[0]!.status, 'paid');
});

test('rejected payments fail their draws with the code; another bankgiro or a broken file is refused', async () => {
  const { service, register } = await setup();
  const m = await register('bac_1');
  await read(service, { kind: 'mandate-notice', writtenOn: '2026-12-02', bankgiro: '9912346', notices: [notice(m.payerNumber, '04', '32')] });
  const d = await service.orderCollection({ sourceEventId: 'e1', invoiceId: 'inv_1', payerAccountId: 'bac_1', partyId: 'pty_anna', market: 'SE', currency: 'SEK', amount: 41_200, dueDate: '2026-12-28', reference: '202600000121' });
  await read(service, { kind: 'rejected-payments', writtenOn: '2026-12-02', bankgiro: '9912346', collections: [{ payerNumber: m.payerNumber, paymentDate: d.paymentDate, amount: 41_200, reference: d.reference, commentCode: '02' }] });
  assert.deepEqual([(await service.collections({ invoiceId: 'inv_1' }))[0]!.status, (await service.collections({ invoiceId: 'inv_1' }))[0]!.result?.code], ['failed', 'rejected-02']);
  await assert.rejects(service.importAutogiroReport(writeAutogiroReport({ ...PAYEE, bankgiro: '1234567' }, { kind: 'mandate-notice', writtenOn: '2026-12-02', bankgiro: '1234567', notices: [] }), 'job'), (e: unknown) => e instanceof PaymentsError && e.code === 'validation' && /bankgiro 1234567/.test(e.message));
  await assert.rejects(service.importAutogiroReport('not a report', 'job'), (e: unknown) => e instanceof PaymentsError && e.code === 'validation');
});

test("a refund by the payer's bank (TK77) reverses the draw's payment once; an unknown one is kept without a payment", async () => {
  const { store, service, register } = await setup();
  const m = await register('bac_1');
  await read(service, { kind: 'mandate-notice', writtenOn: '2026-12-02', bankgiro: '9912346', notices: [notice(m.payerNumber, '04', '32')] });
  const d = await service.orderCollection({ sourceEventId: 'e1', invoiceId: 'inv_1', payerAccountId: 'bac_1', partyId: 'pty_anna', market: 'SE', currency: 'SEK', amount: 41_200, dueDate: '2026-12-28', reference: '202600000121' });
  const paid = await read(service, { kind: 'payment-specification', writtenOn: '2026-12-28', bankgiro: '9912346', collections: [{ payerNumber: m.payerNumber, paymentDate: d.paymentDate, amount: 41_200, reference: d.reference, status: '0' }], refunds: [] });
  const refund = { payerNumber: m.payerNumber, originalPaymentDate: d.paymentDate, amount: 41_200, reference: d.reference, refundedOn: '2027-01-12', reasonCode: '02' };
  const unknown = { ...refund, reference: '202600000999' };
  const r = await read(service, { kind: 'payment-specification', writtenOn: '2027-01-12', bankgiro: '9912346', collections: [], refunds: [refund, unknown] });
  assert.deepEqual(r.outcome.refunds.map((x) => x.paymentId), [paid.outcome.paymentIds[0], undefined]);
  assert.deepEqual(await store.reversal(paid.outcome.paymentIds[0]!), { paymentId: paid.outcome.paymentIds[0], amount: 41_200, reasonCode: '02', reversedOn: '2027-01-12', at: now });
  const reversed = (await store.pendingEvents(50)).filter((e) => e.type === 'payment.reversed');
  assert.deepEqual(reversed.map((e) => [e.paymentId, e.data.amount, e.data.reasonCode]), [[paid.outcome.paymentIds[0], 41_200, '02']]);
  // The same refund in another report reverses nothing more.
  await read(service, { kind: 'payment-specification', writtenOn: '2027-01-13', bankgiro: '9912346', collections: [], refunds: [refund] });
  assert.equal((await store.pendingEvents(50)).filter((e) => e.type === 'payment.reversed').length, 1);
});
