/** Draws by Autogiro and the file to Bankgirot (ADR 0042, step 7e). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryPaymentsStore, PaymentsError, PaymentsService, type Mandate } from '../src/index.ts';

let now = '2026-12-01T10:00:00.000Z';
function setup(o: { autogiro?: boolean } = {}) {
  let n = 0;
  now = '2026-12-01T10:00:00.000Z';
  const store = new InMemoryPaymentsStore();
  const service = new PaymentsService({
    store,
    providers: [],
    clock: { now: () => now },
    ids: { next: (prefix) => `${prefix}_${++n}` },
    ...(o.autogiro === false ? {} : { autogiro: { customerNumber: '123456', bankgiro: '9912346' } }),
    personalNumbers: { personalNumberOf: async (partyId) => (partyId === 'pty_anna' ? '198001011234' : null) },
  });
  return { store, service };
}

const mandate = (o: Partial<Mandate> = {}): Mandate => ({
  id: 'mnd_1',
  partyId: 'pty_anna',
  payerAccountId: 'bac_1',
  market: 'SE',
  scheme: 'autogiro',
  payerNumber: '0000000000000018',
  account: { clearing: '8327', account: '9417628' },
  source: 'paper',
  signedAt: '2026-11-30T15:00:00.000Z',
  status: 'active',
  createdAt: '2026-11-30T16:00:00.000Z',
  createdBy: 'clerk',
  ...o,
});

const order = (invoiceId = 'inv_1', o: Record<string, unknown> = {}) => ({
  sourceEventId: `evt_${invoiceId}`,
  invoiceId,
  payerAccountId: 'bac_1',
  partyId: 'pty_anna',
  market: 'SE',
  currency: 'SEK',
  amount: 41_200,
  dueDate: '2026-12-26',
  reference: '202600000121',
  ...o,
});

const rejects = (p: Promise<unknown>, code: string, re: RegExp) => assert.rejects(p, (e: unknown) => e instanceof PaymentsError && e.code === code && re.test(e.message));

test('a draw is ordered with the active mandate on the next bank day, once per invoice', async () => {
  const { store, service } = setup();
  await store.addMandate(mandate());
  // 26 December 2026 is Boxing Day, a Saturday: the next bank day is Monday 28 December.
  const c = await service.orderCollection(order());
  assert.deepEqual([c.status, c.paymentDate, c.payerNumber, c.mandateId], ['ordered', '2026-12-28', '0000000000000018', 'mnd_1']);
  assert.equal((await service.orderCollection(order())).id, c.id, 'the same order again gives the same draw');
  await rejects(service.orderCollection(order('inv_2', { reference: 'OCR-1' })), 'validation', /OCR/);
});

test('without an active mandate the draw fails at once, and is never sent', async () => {
  const { store, service } = setup();
  await store.addMandate(mandate({ status: 'pending' }));
  const c = await service.orderCollection(order());
  assert.deepEqual([c.status, c.result?.code, c.payerNumber], ['failed', 'no-mandate', undefined]);
});

test('the file to Bankgirot carries the new mandate, the draws and later their cancellation, each once', async () => {
  const { store, service } = setup();
  await service.registerMandate({ partyId: 'pty_anna', payerAccountId: 'bac_2', market: 'SE', scheme: 'autogiro', account: { clearing: '83279', account: '1234567' }, source: 'paper', signedAt: '2026-11-30T15:00:00.000Z' }, 'clerk');
  await store.addMandate(mandate());
  await service.orderCollection(order('inv_1'));
  await service.orderCollection(order('inv_2', { reference: '202600000139', amount: 30_000 }));
  const f1 = await service.makeAutogiroFile('bank-file-job');
  assert.deepEqual([f1.mandateIds.length, f1.collectionIds.length, f1.partyIds], [1, 2, ['pty_anna']]);
  const lines = f1.content!.split('\r\n').slice(0, -1);
  assert.deepEqual(lines.map((l) => l.slice(0, 2)), ['01', '04', '01', '82', '82']);
  assert.equal(lines[1]!.slice(28, 32), '8327', 'the Swedbank clearing number without its fifth digit');
  assert.deepEqual((await service.collections({ payerAccountId: 'bac_1' })).map((c) => c.status), ['sent', 'sent']);
  await rejects(service.makeAutogiroFile('bank-file-job'), 'conflict', /Nothing waits/);

  // The second invoice is paid another way before the draw: a cancellation goes in the next file.
  const cancelled = await service.cancelCollectionFor('inv_2', 'The invoice was paid');
  assert.equal(cancelled?.status, 'cancelled');
  const f2 = await service.makeAutogiroFile('bank-file-job');
  assert.deepEqual([f2.collectionIds, f2.collectionCancellationIds.length], [[], 1]);
  assert.match(f2.content!, /^25000991234600000000000000182026122800000003000082/m);
});

test('a draw called off before it is sent never goes; a cancelled mandate goes as TK03 on its day', async () => {
  const { store, service } = setup();
  await store.addMandate(mandate());
  await service.orderCollection(order());
  await service.cancelCollectionFor('inv_1', 'Credited');
  // The mandate was sent in an earlier file: Bankgirot has it, so its cancellation goes.
  await store.addAutogiroFile({ id: 'agf_0', mandateIds: ['mnd_1'], mandateCancellationIds: [], collectionIds: [], collectionCancellationIds: [], partyIds: ['pty_anna'], sha256: 'x', createdBy: 'job', createdAt: now, content: '' });
  await service.cancelMandate('mnd_1', { reason: 'payer-request' }, 'clerk');
  const f = await service.makeAutogiroFile('job');
  assert.deepEqual([f.collectionIds, f.collectionCancellationIds, f.mandateCancellationIds], [[], [], ['mnd_1']]);
  assert.match(f.content!, /^0300099123460000000000000018 {52}\r$/m);
});

test('the file needs the insurer at Bankgirot and the payer\'s personal number; it is erased with the party', async () => {
  await rejects(setup({ autogiro: false }).service.makeAutogiroFile('job'), 'not_found', /customer number/);
  const { service } = setup();
  await service.registerMandate({ partyId: 'pty_bo', payerAccountId: 'bac_9', market: 'SE', scheme: 'autogiro', account: { clearing: '8327', account: '1234567' }, source: 'paper', signedAt: '2026-11-30T15:00:00.000Z' }, 'clerk');
  await rejects(service.makeAutogiroFile('job'), 'conflict', /personal number/);

  const s2 = setup();
  await s2.service.registerMandate({ partyId: 'pty_anna', payerAccountId: 'bac_1', market: 'SE', scheme: 'autogiro', account: { clearing: '8327', account: '1234567' }, source: 'paper', signedAt: '2026-11-30T15:00:00.000Z' }, 'clerk');
  const f = await s2.service.makeAutogiroFile('job');
  await s2.service.erasePayee('pty_anna');
  assert.equal((await s2.service.autogiroFile(f.id)).content, null);
});

test("billing's invoice events: issued with autogiro is drawn, paid or credited first calls it off, others are left", async () => {
  const { store, service } = setup();
  await store.addMandate(mandate());
  const issued = (invoiceId: string, paymentMethod: string) => ({
    id: `bev_${invoiceId}`,
    type: 'invoice.issued',
    invoiceId,
    market: 'SE',
    data: { accountId: 'bac_1', partyId: 'pty_anna', dueDate: '2026-12-26', total: 41_200, currency: 'SEK', reference: `2026000001${invoiceId.slice(-2)}`, paymentMethod },
  });
  assert.equal(await service.handleInvoiceEvent(issued('inv_11', 'invoice')), null, 'an invoice to pay is not drawn');
  const drawn = await service.handleInvoiceEvent(issued('inv_12', 'autogiro'));
  assert.deepEqual([drawn?.status, drawn?.paymentDate, drawn?.reference], ['ordered', '2026-12-28', '202600000112']);
  const paid = await service.handleInvoiceEvent({ id: 'bev_p', type: 'invoice.paid', invoiceId: 'inv_12', market: 'SE', data: {} });
  assert.equal(paid?.status, 'cancelled');
  assert.equal(await service.handleInvoiceEvent({ id: 'bev_o', type: 'invoice.overdue', invoiceId: 'inv_12', market: 'SE', data: {} }), null);
});
