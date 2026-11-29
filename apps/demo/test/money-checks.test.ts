/** B1, B2 and B5–B7, each with a case that holds and one that does not. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CheckResult } from '../src/checks.ts';
import { moneyChecks } from '../src/money-checks.ts';
import type { Invoice, PremiumPlan } from '../src/petvold.ts';
import type { StoredEvent } from '../src/store.ts';
import { event } from './helpers.ts';

const NOW = new Date('2026-11-30T12:00:00Z');
const LONG_AGO = '2026-11-30T11:00:00.000Z';
const SEK = (amount: number) => ({ amount, currency: 'SEK' });

let n = 0;
/** An event on a day (Stockholm), each a minute after the one before. */
function ev(type: string, subject: string, data: Record<string, unknown>, day = '2026-11-01'): StoredEvent {
  n++;
  const e = event({ id: `evt_${n}`, type: `petvold.${type}.v1`, subject, time: `${day}T${String(8 + Math.floor(n / 60) % 10).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}:00.000Z`, sequence: String(n).padStart(20, '0'), data });
  return { id: e.id, seq: n, event: e, receivedAt: LONG_AGO, deliveries: 1, variants: 1 };
}

const plan = (o: { termPremium?: number; premiums?: number[]; termNo?: number } = {}) =>
  ({
    id: 'ppl_1',
    policyId: 'pol_1',
    termNo: o.termNo ?? 1,
    plan: { currency: 'SEK', termPremium: o.termPremium ?? 300000, installments: (o.premiums ?? [150000, 150000]).map((p, i) => ({ seq: i + 1, premium: p, amount: p })), total: 300000 },
  }) as unknown as PremiumPlan;
const invoice = (o: Partial<{ total: number; lines: { planId: string; seq: number; amount: number }[]; credited: number }> = {}) =>
  ({ id: 'inv_1', number: 'SE-2026-000001', currency: 'SEK', createdAt: LONG_AGO, total: o.total ?? 150000, credited: o.credited ?? 0, lines: o.lines ?? [{ planId: 'ppl_1', seq: 1, amount: 150000 }] }) as unknown as Invoice;

function check(id: string, events: StoredEvent[], o: { invoices?: Invoice[]; plans?: PremiumPlan[] } = {}): CheckResult {
  const r = moneyChecks({ events, invoices: o.invoices ? { ok: true, value: o.invoices } : null, plans: o.plans ? { ok: true, value: o.plans } : null, now: NOW, waitMs: 120_000 });
  return r.find((x) => x.id === id)!;
}
const codes = (r: CheckResult) => r.findings.map((f) => `${f.status}:${f.reason.code}`);
const issued = () => ev('policy.issued', 'pol_1', { policyId: 'pol_1', premium: SEK(300000) });

test('B1: a term has a plan with its premium, split exactly into installments', () => {
  assert.deepEqual(codes(check('B1', [issued()], { plans: [plan()] })), []);
  assert.deepEqual(codes(check('B1', [issued()], { plans: [plan({ premiums: [150000, 149999] })] })), ['fail:installments-differ']);
  assert.deepEqual(codes(check('B1', [issued()], { plans: [plan({ termPremium: 290000 })] })), ['fail:plan-premium-differs']);
  assert.deepEqual(codes(check('B1', [issued()], { plans: [] })), ['fail:plan-missing']);
  // Without an answer from Petvold it waits.
  const down = moneyChecks({ events: [issued()], invoices: null, plans: { ok: false, status: 0, message: 'down' }, now: NOW, waitMs: 1 }).find((x) => x.id === 'B1')!;
  assert.deepEqual(codes(down), ['waiting:petvold-unreachable']);
});

test('B2: an invoice is its lines, each an installment, and credited as its credit notes', () => {
  assert.deepEqual(codes(check('B2', [], { invoices: [invoice()], plans: [plan()] })), []);
  assert.deepEqual(codes(check('B2', [], { invoices: [invoice({ total: 150001 })], plans: [plan()] })), ['fail:lines-differ']);
  assert.deepEqual(codes(check('B2', [], { invoices: [invoice({ lines: [{ planId: 'ppl_1', seq: 3, amount: 150000 }] })], plans: [plan()] })), ['fail:line-not-in-plan']);
  assert.deepEqual(codes(check('B2', [ev('invoice.credited', 'inv_1', { invoiceId: 'inv_1', total: 5000 })], { invoices: [invoice({ credited: 5000 })], plans: [plan()] })), []);
  assert.deepEqual(codes(check('B2', [], { invoices: [invoice({ credited: 5000 })], plans: [plan()] })), ['fail:credited-differs']);
});

test('B5: a reminder after seven days, notice after 21, and a payment in time reverses it', () => {
  const inv = () => ev('invoice.issued', 'inv_1', { invoiceId: 'inv_1', dueDate: '2026-10-01', policyIds: ['pol_1'] }, '2026-09-15');
  const overdue = (day: string) => ev('invoice.overdue', 'inv_1', { invoiceId: 'inv_1', dueDate: '2026-10-01', reminderNo: 1 }, day);
  const cancelled = (day: string) => ev('policy.cancelled', 'pol_1', { policyId: 'pol_1', transactionId: 'ptx_9', reason: 'unpaid-premium', effectiveDate: '2026-11-05', refund: SEK(0) }, day);
  const paid = () => ev('invoice.paid', 'inv_1', { invoiceId: 'inv_1', paidOn: '2026-10-30' }, '2026-10-30');
  const reinstated = () => ev('policy.reinstated', 'pol_1', { policyId: 'pol_1', reverses: 'ptx_9' }, '2026-10-30');
  assert.deepEqual(codes(check('B5', [inv(), overdue('2026-10-08'), cancelled('2026-10-22'), paid(), reinstated()])), []);
  assert.deepEqual(codes(check('B5', [inv(), overdue('2026-10-05')])), ['fail:reminded-early']);
  assert.deepEqual(codes(check('B5', [inv(), overdue('2026-10-08'), cancelled('2026-10-15')])), ['fail:noticed-early']);
  assert.deepEqual(codes(check('B5', [inv(), cancelled('2026-10-22')])), ['fail:cancelled-without-reminder']);
  assert.deepEqual(codes(check('B5', [inv(), overdue('2026-10-08'), cancelled('2026-10-22'), paid()])), ['fail:paid-not-reinstated']);
  // A payment before the notice is not one that should reverse it.
  const early = () => ev('invoice.paid', 'inv_1', { invoiceId: 'inv_1', paidOn: '2026-10-09' }, '2026-10-09');
  assert.deepEqual(codes(check('B5', [inv(), overdue('2026-10-08'), early(), cancelled('2026-10-22')])), []);
});

test('B6: a refund of credit is paid out once with its amount', () => {
  const refund = () => ev('refund.ordered', 'ref_1', { refundId: 'ref_1', partyId: 'pty_1', amount: 12000, currency: 'SEK' });
  const paid = (amount = 12000, orderId = 'ref_1') => ev('payout.paid', 'pyo_1', { payoutId: 'pyo_1', purpose: 'premium-refund', partyId: 'pty_1', orderId, amount, currency: 'SEK' });
  assert.deepEqual(codes(check('B6', [refund(), paid()])), []);
  assert.deepEqual(codes(check('B6', [refund(), paid(11000)])), ['fail:refund-paid-other-amount']);
  assert.deepEqual(codes(check('B6', [refund()])), ['waiting:refund-not-paid-yet']);
  assert.deepEqual(codes(check('B6', [paid(12000, 'ref_9')])), ['fail:refund-unknown']);
});

test('B7: a closed day balances, with an account number for every kind', () => {
  const closed = (debit: number, credit: number, unmapped: string[] = []) => ev('accounting.day_closed', '2026-11-01', { day: '2026-11-01', totals: [{ currency: 'SEK', debit, credit }], unmapped });
  assert.deepEqual(codes(check('B7', [closed(500, 500)])), []);
  assert.deepEqual(codes(check('B7', [closed(500, 400)])), ['fail:day-unbalanced']);
  assert.deepEqual(codes(check('B7', [closed(500, 500, ['evt_x'])])), ['fail:day-unmapped']);
});
