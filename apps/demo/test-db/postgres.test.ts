import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { PostgresStore } from '../src/postgres.ts';
import { event } from '../test/helpers.ts';

const url = process.env.DEMO_TEST_DATABASE_URL ?? 'postgres://petvold:petvold@127.0.0.1:5432/petvold_demo_test?sslmode=disable';
const store = new PostgresStore(url);
const admin = new pg.Pool({ connectionString: url, max: 1 });

beforeEach(async () => {
  await admin.query('truncate event, delivery, rejected, setting, bank_payment restart identity cascade');
});
after(async () => {
  await store.close();
  await admin.end();
});

const delivery = (at: string, id = 'evt_1') => ({ webhookId: id, receivedAt: at, headers: { 'webhook-id': id } });

test('stores an event once and every call, also when calls come at the same time', async () => {
  const e = event();
  const results = await Promise.all([store.receive(e, delivery('2026-11-28T10:00:01Z')), store.receive(e, delivery('2026-11-28T10:00:02Z'))]);
  assert.deepEqual(results.map((r) => r.duplicate).sort(), [false, true]);
  assert.deepEqual(await store.counts(), { events: 1, deliveries: 2, rejected: 0 });
  const found = await store.event('evt_1');
  assert.deepEqual(found?.stored.event, e);
  assert.equal(found?.stored.deliveries, 2);
  assert.equal(found?.deliveries.length, 2);
  assert.equal(found?.stored.variants, 1);
});

test('every event in the order received, and how many contents an id came with', async () => {
  await store.receive(event({ id: 'evt_2', time: '2026-11-28T09:00:00Z' }), { ...delivery('2026-11-28T10:00:00Z', 'evt_2'), bodySha256: 'a' });
  await store.receive(event({ id: 'evt_1', time: '2026-11-27T09:00:00Z' }), { ...delivery('2026-11-28T10:00:01Z', 'evt_1'), bodySha256: 'b' });
  await store.receive(event({ id: 'evt_2' }), { ...delivery('2026-11-28T10:00:02Z', 'evt_2'), bodySha256: 'a' });
  let all = await store.all();
  assert.deepEqual(all.map((s) => [s.id, s.deliveries, s.variants]), [['evt_2', 2, 1], ['evt_1', 1, 1]]);
  await store.receive(event({ id: 'evt_2' }), { ...delivery('2026-11-28T10:00:03Z', 'evt_2'), bodySha256: 'c' });
  all = await store.all();
  assert.deepEqual(all.map((s) => [s.id, s.deliveries, s.variants]), [['evt_2', 3, 2], ['evt_1', 1, 1]]);
  assert.equal((await store.event('evt_2'))?.deliveries[2]?.bodySha256, 'c');
});

test('lists newest first with filters and paging', async () => {
  await store.receive(event({ id: 'evt_1', time: '2026-11-27T10:00:00Z' }), delivery('2026-11-28T10:00:00Z', 'evt_1'));
  await store.receive(event({ id: 'evt_2', type: 'petvold.claim.registered.v1', subject: 'clm_1', time: '2026-11-28T09:00:00Z' }), delivery('2026-11-28T10:00:00Z', 'evt_2'));
  await store.receive(event({ id: 'evt_3', type: 'petvold.policy.renewed.v1', time: '2026-11-28T09:30:00Z', market: 'NO' }), delivery('2026-11-28T10:00:00Z', 'evt_3'));
  const ids = async (f: Parameters<typeof store.events>[0], limit = 10, offset = 0) => (await store.events(f, limit, offset)).map((s) => s.id);
  assert.deepEqual(await ids({}), ['evt_3', 'evt_2', 'evt_1']);
  assert.deepEqual(await ids({ type: 'policy.*' }), ['evt_3', 'evt_1']);
  assert.deepEqual(await ids({ type: 'claim.registered' }), ['evt_2']);
  assert.deepEqual(await ids({ market: 'NO' }), ['evt_3']);
  assert.deepEqual(await ids({ subject: 'clm_1' }), ['evt_2']);
  assert.deepEqual(await ids({ from: '2026-11-28T00:00:00Z', to: '2026-11-28T09:30:00Z' }), ['evt_2']);
  assert.deepEqual(await ids({}, 1, 1), ['evt_2']);
});

test('rejected calls, newest first, and settings', async () => {
  await store.reject({ webhookId: 'evt_9', receivedAt: '2026-11-28T10:00:00Z', reason: 'no-match', headers: { 'webhook-id': 'evt_9' }, body: '{}' });
  await store.reject({ webhookId: null, receivedAt: '2026-11-28T10:01:00Z', reason: 'missing-headers', headers: {}, body: '' });
  assert.deepEqual((await store.rejected(10)).map((r) => r.reason), ['missing-headers', 'no-match']);
  assert.deepEqual((await store.rejected(10, 1)).map((r) => r.reason), ['missing-headers']);
  assert.equal(await store.setting('subscription'), null);
  await store.setSetting('subscription', { id: 'whs_1', secret: 'whsec_a' }, '2026-11-28T10:00:00Z');
  await store.setSetting('subscription', { id: 'whs_1', secret: 'whsec_b' }, '2026-11-28T10:01:00Z');
  assert.deepEqual(await store.setting('subscription'), { id: 'whs_1', secret: 'whsec_b' });
});

test("the bank keeps what it sent, and Petvold's answer", async () => {
  const p = { id: 'fb_1', partyId: 'pty_1', invoiceId: 'inv_1', kind: 'twice' as const, market: 'SE', currency: 'SEK', amount: 41200, reference: '1234567897', bookedOn: '2026-11-30', sentAt: '2026-11-30T10:00:00.000Z', notificationId: 'fbn_1', answer: null };
  await store.addBankPayments([p, { ...p, id: 'fb_2', reference: null }]);
  await store.setBankAnswer('fbn_1', 200);
  const kept = await store.bankPayments();
  assert.deepEqual(kept, [
    { ...p, answer: 200 },
    { ...p, id: 'fb_2', reference: null, answer: 200 },
  ]);
});
