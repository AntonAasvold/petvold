/** Mandates for Autogiro (ADR 0042, punkt 2 and 3). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cancellationDate, InMemoryPaymentsStore, isPayerNumber, luhnDigit, PaymentsError, PaymentsService, payerNumber } from '../src/index.ts';

let now = '2026-12-01T10:00:00.000Z';
function setup() {
  let n = 0;
  now = '2026-12-01T10:00:00.000Z';
  const store = new InMemoryPaymentsStore();
  const service = new PaymentsService({ store, providers: [], clock: { now: () => now }, ids: { next: (prefix) => `${prefix}_${++n}` } });
  return { store, service };
}

const input = (o: Record<string, unknown> = {}) => ({
  partyId: 'pty_anna',
  payerAccountId: 'bac_1',
  market: 'SE',
  scheme: 'autogiro' as const,
  account: { clearing: '8327', account: '9417628' },
  source: 'channel' as const,
  signedAt: '2026-12-01T09:55:00.000Z',
  documentId: 'doc_1',
  ...o,
});

const rejects = (p: Promise<unknown>, code: string, re: RegExp) => assert.rejects(p, (e: unknown) => e instanceof PaymentsError && e.code === code && re.test(e.message));

test('the payer number: 15 digits of the series and a Luhn check digit', () => {
  // The check digit of 7992739871 is 3, the usual example of the method.
  assert.equal(luhnDigit('7992739871'), 3);
  assert.deepEqual([payerNumber(1), payerNumber(123)], ['0000000000000018', '0000000000001230']);
  assert.deepEqual([isPayerNumber('0000000000000018'), isPayerNumber('0000000000000017'), isPayerNumber('18')], [true, false, false]);
  assert.throws(() => payerNumber(0), RangeError);
});

test('a mandate is registered as pending with a payer number, and shown with the account masked', async () => {
  const { service, store } = setup();
  const m = await service.registerMandate(input(), 'channel');
  assert.deepEqual([m.id, m.status, m.payerNumber, m.account], ['mnd_1', 'pending', '0000000000000018', { clearing: '8327', account: '***7628' }]);
  assert.equal((await store.mandate('mnd_1'))?.account.account, '9417628', 'stored in full');
  assert.deepEqual((await service.mandates({ partyId: 'pty_anna' })).map((x) => x.id), ['mnd_1']);
  // One at a time per payer account.
  await rejects(service.registerMandate(input(), 'channel'), 'conflict', /has the mandate mnd_1/);
  await rejects(service.registerMandate(input({ payerAccountId: 'bac_2', account: { clearing: '83', account: '1' } }), 'channel'), 'validation', /clearing/);
  await rejects(service.registerMandate(input({ payerAccountId: 'bac_2', market: 'DE' }), 'channel'), 'validation', /SE market/);
  await rejects(service.registerMandate(input({ payerAccountId: 'bac_2', signedAt: '2026-12-02T09:00:00.000Z' }), 'channel'), 'validation', /future/);
});

test("the payer's cancellation applies today; a new mandate then keeps the payer number", async () => {
  const { service } = setup();
  await service.registerMandate(input(), 'channel');
  const c = await service.cancelMandate('mnd_1', { reason: 'payer-request' }, 'clerk');
  assert.deepEqual([c.status, c.cancellation?.effectiveDate], ['cancelled', '2026-12-01']);
  await rejects(service.cancelMandate('mnd_1', { reason: 'payer-request' }, 'clerk'), 'conflict', /cancelled from/);
  const again = await service.registerMandate(input({ source: 'paper', documentId: undefined }), 'clerk');
  assert.deepEqual([again.id, again.payerNumber], ['mnd_2', '0000000000000018']);
  // Another payer account gets the next number.
  assert.equal((await service.registerMandate(input({ payerAccountId: 'bac_2' }), 'channel')).payerNumber, '0000000000000026');
  await rejects(service.registerMandate(input({ partyId: 'pty_bo', payerAccountId: 'bac_2' }), 'channel'), 'conflict', /another party/);
});

test("the insurer's own cancellation needs 30 days' notice and a note, except for missing funds or a closed account", async () => {
  assert.deepEqual(cancellationDate('insurer-other', '2026-12-01'), { date: '2026-12-31' });
  assert.ok('problem' in cancellationDate('insurer-other', '2026-12-01', '2026-12-20'));
  assert.deepEqual(cancellationDate('account-closed', '2026-12-01'), { date: '2026-12-01' });
  assert.ok('problem' in cancellationDate('payer-request', '2026-12-01', '2026-12-10'));

  const { service } = setup();
  await service.registerMandate(input(), 'channel');
  await rejects(service.cancelMandate('mnd_1', { reason: 'insurer-other' }, 'clerk'), 'validation', /note/);
  await rejects(service.cancelMandate('mnd_1', { reason: 'insurer-other', effectiveDate: '2026-12-15', note: 'Moving to invoices' }, 'clerk'), 'validation', /30 days/);
  const later = await service.cancelMandate('mnd_1', { reason: 'insurer-other', note: 'Moving to invoices' }, 'clerk');
  // Until the day it applies, the mandate stands, and a new one cannot be registered.
  assert.deepEqual([later.status, later.cancellation?.effectiveDate], ['pending', '2026-12-31']);
  await rejects(service.registerMandate(input(), 'channel'), 'conflict', /cancel it first/);
  now = '2026-12-31T10:00:00.000Z';
  assert.equal((await service.mandate('mnd_1')).status, 'cancelled');
});

test('erasing the party empties the bank accounts of its mandates, the payer number stays', async () => {
  const { service } = setup();
  await service.registerMandate(input(), 'channel');
  assert.equal(await service.erasePayee('pty_anna'), 1);
  const m = await service.mandate('mnd_1');
  assert.deepEqual([m.account, m.payerNumber, !!m.erasedAt], [{ clearing: '', account: '' }, '0000000000000018', true]);
});
