/** The shared PaymentsStore suite against Postgres, as the service role payments_service. */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { PostgresPaymentsStore } from '../src/postgres.ts';
import { succeeded } from '../src/index.ts';
import { payeeAccountOf, paymentOf, paymentsStoreSuite, payoutOf } from '../test-suites/payments-store.ts';

const ownerUrl = process.env.TEST_DATABASE_URL;
const serviceUrl = process.env.PAYMENTS_TEST_DATABASE_URL;
if (!ownerUrl || !serviceUrl) throw new Error('TEST_DATABASE_URL or PAYMENTS_TEST_DATABASE_URL is missing. Copy .env.example to .env.');

const admin = new pg.Pool({ connectionString: ownerUrl, max: 1 });
const pool = new pg.Pool({ connectionString: serviceUrl, max: 4 });
after(async () => {
  await pool.end();
  await admin.end();
});
const clean = () => admin.query('truncate payments.payment_reversal, payments.autogiro_report, payments.autogiro_file, payments.collection, payments.mandate, payments.payer_number_series, payments.payout_file, payments.payment_file, payments.clinic_agreement_ending, payments.clinic_agreement, payments.outbox, payments.payout_step, payments.payout, payments.payee_account, payments.payment cascade');

paymentsStoreSuite('PostgresPaymentsStore', async () => {
  await clean();
  return { store: new PostgresPaymentsStore(pool) };
});

test('a payment never changes, and the amount is above zero', async () => {
  await clean();
  const store = new PostgresPaymentsStore(pool);
  await store.addPayment(paymentOf(1), succeeded('evt_1', paymentOf(1)));
  await assert.rejects(pool.query(`update payments.payment set amount = 1`), /permission denied/);
  await assert.rejects(pool.query(`delete from payments.payment`), /permission denied/);
  await assert.rejects(pool.query(`update payments.outbox set data = '{}'`), /permission denied/);
  const zero = paymentOf(2, { amount: 0 });
  await assert.rejects(store.addPayment(zero, succeeded('evt_2', zero)), /check/);
  assert.equal((await store.pendingEvents(10)).length, 1);
});

test('payee accounts are only ever erased, once; payouts and their steps never change', async () => {
  await clean();
  const store = new PostgresPaymentsStore(pool);
  await store.addPayeeAccount(payeeAccountOf(1));
  await store.addPayout(payoutOf(1), { status: 'awaiting-details', at: '2026-12-01T10:00:00.000Z', by: 'payments' }, []);
  await assert.rejects(pool.query(`update payments.payee_account set created_by = 'x'`), /permission denied/);
  await assert.rejects(pool.query(`update payments.payee_account set details = '{"clearing":"1","account":"2"}'`), /except to be erased once/);
  await assert.rejects(pool.query(`update payments.payee_account set details = '{}'`), /except to be erased once/, 'not without erased_at');
  await store.erasePayeeAccounts('pty_anna', '2026-12-02T10:00:00.000Z');
  await assert.rejects(pool.query(`update payments.payee_account set erased_at = now(), details = '{}'`), /except to be erased once/, 'once');
  await assert.rejects(pool.query(`update payments.payout set amount = 1`), /permission denied/);
  await assert.rejects(pool.query(`delete from payments.payout_step`), /permission denied/);
  await store.addPayoutFile({ id: 'pof_1', provider: 'bank-file', market: 'SE', currency: 'SEK', executionDate: '2026-12-01', payoutIds: ['pyo_1'], total: 100, sha256: 'a'.repeat(64), createdBy: 'x', createdAt: '2026-12-01T10:00:00.000Z', content: '<x/>' });
  await assert.rejects(pool.query(`update payments.payout_file set content = '<y/>'`), /except to have its content erased once/);
  await assert.rejects(pool.query(`update payments.payout_file set total = 1`), /permission denied/);
});
