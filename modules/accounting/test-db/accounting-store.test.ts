/** The shared AccountingStore suite against Postgres, as the service role accounting_service. */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { PostgresAccountingStore } from '../src/postgres.ts';
import { AccountingService } from '../src/index.ts';
import { accountingStoreSuite, addOf } from '../test-suites/accounting-store.ts';

const ownerUrl = process.env.TEST_DATABASE_URL;
const serviceUrl = process.env.ACCOUNTING_TEST_DATABASE_URL;
if (!ownerUrl || !serviceUrl) throw new Error('TEST_DATABASE_URL or ACCOUNTING_TEST_DATABASE_URL is missing. Copy .env.example to .env.');

const admin = new pg.Pool({ connectionString: ownerUrl, max: 1 });
const pool = new pg.Pool({ connectionString: serviceUrl, max: 4 });
after(async () => {
  await pool.end();
  await admin.end();
});
const clean = () => admin.query('truncate accounting.outbox, accounting.day_close, accounting.chart_version, accounting.verification_line, accounting.verification, accounting.verification_number_series cascade');

accountingStoreSuite('PostgresAccountingStore', async () => {
  await clean();
  return { store: new PostgresAccountingStore(pool) };
});

test('a verification never changes, and a line is debit or credit', async () => {
  await clean();
  const store = new PostgresAccountingStore(pool);
  await addOf(store, 1, '2026-12-01');
  await assert.rejects(pool.query(`update accounting.verification set text = 'x'`), /permission denied/);
  await assert.rejects(pool.query(`delete from accounting.verification_line`), /permission denied/);
  await assert.rejects(addOf(store, 7, '2026-12-01', { id: 'ver_bad', source: { eventId: 'e_bad', eventType: 'x', objectType: 'invoice', objectId: 'inv_x' }, lines: [{ account: 'bank', debit: 5, credit: 5 }] }), /check/);
  await assert.rejects(pool.query(`delete from accounting.day_close`), /permission denied/);
});

test("an import's opening entry is stored against the opening balance (ADR 0049)", async () => {
  await clean();
  let n = 0;
  const service = new AccountingService({ store: new PostgresAccountingStore(pool), sources: { invoice: async () => null, creditNote: async () => null }, clock: { now: () => '2026-12-21T10:00:00.000Z' }, ids: { next: (p) => `${p}_open${++n}` } });
  const v = (await service.bookOpening({ importId: 'imp_1', market: 'SE', currency: 'SEK', onDate: '2026-12-21', receivables: [{ payerAccountId: 'bac_1', amount: 35_000 }] }))!;
  assert.deepEqual(await service.verification(v.id), v);
  assert.equal((await service.bookOpening({ importId: 'imp_1', market: 'SE', currency: 'SEK', onDate: '2026-12-21', receivables: [{ payerAccountId: 'bac_1', amount: 35_000 }] }))!.id, v.id);
  // CI rolls the migrations back after the tests: leave nothing an older schema cannot hold.
  await clean();
});
