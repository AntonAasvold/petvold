/** Each check with events written by hand: one case that holds and one that does not. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runChecks, statusOf, type CheckId, type CheckResult } from '../src/checks.ts';
import type { Rejected, StoredEvent } from '../src/store.ts';

const SOURCE: Record<string, string> = { policy: 'policies', application: 'policies', claim: 'claims', notice: 'communications', invoice: 'billing', payout: 'payments', collection: 'payments' };
const NOW = new Date('2026-11-29T12:00:00Z');
const WAIT = 120_000;
const LONG_AGO = '2026-11-29T11:00:00.000Z';
const JUST_NOW = '2026-11-29T11:59:30.000Z';

let n = 0;
/** An event as stored, received long ago unless said otherwise. Each call is a minute after the one before, so make them in order. */
function ev(type: string, subject: string, data: Record<string, unknown>, o: Partial<{ time: string; receivedAt: string; deliveries: number; variants: number }> = {}): StoredEvent {
  n++;
  const time = o.time ?? new Date(Date.parse('2026-11-01T08:00:00Z') + n * 60_000).toISOString();
  return {
    id: `evt_${n}`,
    seq: n,
    receivedAt: o.receivedAt ?? LONG_AGO,
    deliveries: o.deliveries ?? 1,
    variants: o.variants ?? 1,
    event: {
      specversion: '1.0',
      id: `evt_${n}`,
      source: `/petvold/${SOURCE[type.split('.')[0]!]}`,
      type: `petvold.${type}.v1`,
      subject,
      time,
      datacontenttype: 'application/json',
      market: 'SE',
      sequence: String(n).padStart(20, '0'),
      data,
    },
  };
}

function check(id: CheckId, events: StoredEvent[], rejected: Rejected[] = []): CheckResult {
  return runChecks({ events, rejected, now: NOW, waitMs: WAIT }).find((r) => r.id === id)!;
}

const codes = (r: CheckResult) => r.findings.map((f) => `${f.status}:${f.reason.code}`);
const SEK = (amount: number) => ({ amount, currency: 'SEK' });

const issued = (policyId = 'pol_1', o: Record<string, unknown> = {}) =>
  ev('policy.issued', policyId, { policyId, transactionId: 'ptx_1', animalId: 'ani_1', policyholderPartyId: 'pty_1', productVersion: 'SE-HUND-BAS@2026.1', startDate: '2026-01-01', endDate: '2027-01-01', premium: SEK(400000), ...o });

test('every check holds with no events', () => {
  const results = runChecks({ events: [], rejected: [], now: NOW, waitMs: WAIT });
  assert.equal(results.length, 14);
  assert.ok(results.every((r) => statusOf(r) === 'ok'));
});

test('H1: a rejected call fails until it is acknowledged', () => {
  assert.equal(statusOf(check('H1', [issued()])), 'ok');
  const r = check('H1', [], [{ id: 3, webhookId: 'evt_x', receivedAt: LONG_AGO, reason: 'no-match', headers: {}, body: '{}' }]);
  assert.deepEqual(codes(r), ['fail:rejected']);
  assert.equal(r.findings[0]!.object, 'evt_x');
});

test('H2: a repeat counts once and is shown, the same id with another event fails', () => {
  const r = check('H2', [issued('pol_1'), ev('policy.renewed', 'pol_1', {}, { deliveries: 3 })]);
  assert.equal(statusOf(r), 'ok');
  assert.deepEqual(r.info, { code: 'duplicates', n: 2 });
  assert.deepEqual(codes(check('H2', [ev('policy.renewed', 'pol_1', {}, { deliveries: 2, variants: 2 })])), ['fail:same-id-other-content']);
});

test('H3: whole amounts with one currency hold; a fraction, a bad code or two currencies fail', () => {
  const claim = ev('claim.decided', 'clm_1', { claimId: 'clm_1', decisionId: 'dec_1', seq: 1, payout: 120000, currency: 'SEK' });
  assert.equal(statusOf(check('H3', [issued(), claim])), 'ok');
  assert.deepEqual(codes(check('H3', [issued('pol_1', { premium: { amount: 12.5, currency: 'SEK' } })])), ['fail:amount-not-integer']);
  assert.deepEqual(codes(check('H3', [ev('claim.payout_ordered', 'clm_1', { claimId: 'clm_1', amount: 100, currency: 'kr' })])), ['fail:bad-currency']);
  const r = check('H3', [issued(), ev('policy.cancelled', 'pol_1', { policyId: 'pol_1', refund: { amount: 100, currency: 'EUR' } })]);
  assert.deepEqual(codes(r), ['fail:several-currencies']);
  assert.equal(r.findings[0]!.object, 'pol_1');
});

test('P1: an accepted application gives a policy; without one it waits, then fails', () => {
  const accepted = (receivedAt = LONG_AGO) => ev('application.accepted', 'app_1', { applicationId: 'app_1', policyId: 'pol_1' }, { receivedAt });
  assert.equal(statusOf(check('P1', [accepted(), issued('pol_1', { applicationId: 'app_1' })])), 'ok');
  assert.deepEqual(codes(check('P1', [accepted(JUST_NOW)])), ['waiting:no-policy-for-application']);
  assert.deepEqual(codes(check('P1', [accepted()])), ['fail:no-policy-for-application']);
});

test('P2: a renewal follows the term before it; a gap or a missing term fails', () => {
  const renewed = (termNo: number, startDate: string) => ev('policy.renewed', 'pol_1', { policyId: 'pol_1', termNo, startDate, endDate: '2028-01-01', premium: SEK(420000) });
  assert.equal(statusOf(check('P2', [issued(), renewed(2, '2027-01-01')])), 'ok');
  assert.deepEqual(codes(check('P2', [issued(), renewed(2, '2027-01-02')])), ['fail:term-gap']);
  assert.deepEqual(codes(check('P2', [issued(), renewed(3, '2027-01-01')])), ['fail:previous-term-missing']);
});

test('P3: a cancellation within a term with at most its premium back; more, or outside the terms, fails', () => {
  const cancelled = (effectiveDate: string, refund: number) => ev('policy.cancelled', 'pol_1', { policyId: 'pol_1', transactionId: 'ptx_9', reason: 'customer', effectiveDate, refund: SEK(refund) });
  assert.equal(statusOf(check('P3', [issued(), cancelled('2026-07-01', 200000)])), 'ok');
  // A change that raised the premium raises the most that can come back.
  const changed = () => ev('policy.changed', 'pol_1', { policyId: 'pol_1', termNo: 1, changeNo: 1, from: '2026-03-01', premiumAdjustment: 50000, currency: 'SEK' });
  assert.equal(statusOf(check('P3', [issued(), changed(), cancelled('2026-01-01', 450000)])), 'ok');
  assert.deepEqual(codes(check('P3', [issued(), cancelled('2026-07-01', 400001)])), ['fail:refund-too-large']);
  assert.deepEqual(codes(check('P3', [issued(), cancelled('2027-03-01', 0)])), ['fail:outside-terms']);
});

test('P4: a reinstatement reverses a cancellation once; an unknown or a second one fails', () => {
  const cancelled = ev('policy.cancelled', 'pol_1', { policyId: 'pol_1', transactionId: 'ptx_9', effectiveDate: '2026-07-01', refund: SEK(0) });
  const reinstated = (reverses: string) => ev('policy.reinstated', 'pol_1', { policyId: 'pol_1', transactionId: 'ptx_10', reverses });
  assert.equal(statusOf(check('P4', [issued(), cancelled, reinstated('ptx_9')])), 'ok');
  assert.deepEqual(codes(check('P4', [issued(), cancelled, reinstated('ptx_9'), reinstated('ptx_9')])), ['fail:reversed-twice']);
  assert.deepEqual(codes(check('P4', [issued(), reinstated('ptx_8')])), ['fail:reverses-unknown']);
});

test('P5: a transfer moves the policy from its policyholder; from anyone else fails', () => {
  const transferred = (fromPartyId: string, toPartyId: string) => ev('policy.transferred', 'pol_1', { policyId: 'pol_1', fromPartyId, toPartyId, from: '2026-06-01' });
  assert.equal(statusOf(check('P5', [issued(), transferred('pty_1', 'pty_2'), transferred('pty_2', 'pty_3')])), 'ok');
  const r = check('P5', [issued(), transferred('pty_1', 'pty_2'), transferred('pty_1', 'pty_3')]);
  assert.deepEqual(codes(r), ['fail:not-the-policyholder']);
  assert.equal(r.findings[0]!.reason.holder, 'pty_2');
});

test('S1: a claim begins with claim.registered; an event before it fails', () => {
  const registered = (time?: string) => ev('claim.registered', 'clm_1', { claimId: 'clm_1', policyId: 'pol_1' }, time ? { time } : {});
  const decided = ev('claim.decided', 'clm_1', { claimId: 'clm_1', decisionId: 'dec_1', seq: 1, payout: 0, currency: 'SEK' }, { time: '2026-11-10T10:00:00Z' });
  assert.equal(statusOf(check('S1', [registered('2026-11-10T09:00:00Z'), decided])), 'ok');
  assert.deepEqual(codes(check('S1', [registered('2026-11-10T11:00:00Z'), decided])), ['fail:before-registered']);
  assert.deepEqual(codes(check('S1', [decided])), ['fail:registered-missing']);
});

test('S4: a life claim pays the policy\'s life sum times the share for the age; more, no cover or a wrong amount fails (ADR 0043)', () => {
  const life = (sum: number) => ({ sum: SEK(sum), coverFrom: '2026-01-01', coverTo: '2027-01-01' });
  const registered = (claimId: string, died: string) => ev('claim.registered', claimId, { claimId, policyId: 'pol_1', treatmentFrom: died, treatmentTo: died, kind: 'life' });
  const decided = (claimId: string, payout: number, sum: number, valueBp: number, outcome = 'partial') =>
    ev('claim.decided', claimId, { claimId, decisionId: `dec_${claimId}`, seq: 1, outcome, payout, currency: 'SEK', life: { sum: SEK(sum), ageYears: 7, valueBp } });
  const policy = [issued('pol_1', { life: life(2_000_000) }), ev('policy.changed', 'pol_1', { policyId: 'pol_1', transactionId: 'ptx_2', termNo: 1, changeNo: 1, from: '2026-09-01', premiumAdjustment: -1000, currency: 'SEK' })];
  // 20 000 kr at 75 % in August; a raise in its waiting period may pay less; a rejection pays nothing.
  const good = [...policy, registered('clm_a', '2026-08-10'), decided('clm_a', 1_500_000, 2_000_000, 7_500), registered('clm_b', '2026-08-11'), decided('clm_b', 750_000, 1_000_000, 7_500), registered('clm_c', '2026-08-12'), decided('clm_c', 0, 2_000_000, 7_500, 'rejected')];
  const ok = check('S4', good);
  assert.deepEqual([statusOf(ok), ok.checked], ['ok', 3]);
  // The change in September removed the life cover; 30 000 kr is above the policy's sum; 7 500 kr is not 75 % of 20 000 kr.
  const bad = [...policy, registered('clm_d', '2026-09-10'), decided('clm_d', 750_000, 1_000_000, 7_500), registered('clm_e', '2026-08-10'), decided('clm_e', 2_250_000, 3_000_000, 7_500), registered('clm_f', '2026-08-10'), decided('clm_f', 750_000, 2_000_000, 7_500)];
  assert.deepEqual(codes(check('S4', bad)), ['fail:life-without-cover', 'fail:life-sum-above-policy', 'fail:life-payout']);
  const noBasis = [...policy, registered('clm_g', '2026-08-10'), ev('claim.decided', 'clm_g', { claimId: 'clm_g', decisionId: 'dec_g', seq: 1, outcome: 'approved', payout: 2_000_000, currency: 'SEK' })];
  assert.deepEqual(codes(check('S4', noBasis)), ['fail:life-basis-missing']);
});

test('A1: an invoice drawn by Autogiro is paid, failed or credited within days of its due date; a failed draw is of one (ADR 0042)', () => {
  const issued = (invoiceId: string, dueDate: string, paymentMethod = 'autogiro') => ev('invoice.issued', invoiceId, { invoiceNo: invoiceId, accountId: 'bac_1', partyId: 'pty_1', issueDate: '2026-11-01', dueDate, total: 41_200, currency: 'SEK', reference: '202600000121', policyIds: ['pol_1'], paymentMethod });
  const paid = (invoiceId: string) => ev('invoice.paid', invoiceId, { invoiceNo: invoiceId });
  const failed = (invoiceId: string) => ev('collection.failed', 'col_1', { invoiceId, payerAccountId: 'bac_1', partyId: 'pty_1', amount: 41_200, currency: 'SEK', paymentDate: '2026-11-20', code: 'status-1' });
  // NOW is 29 November: due on the 20th is past its five days, due on the 27th waits.
  const ok = check('A1', [issued('inv_a', '2026-11-20'), paid('inv_a'), issued('inv_b', '2026-11-20'), failed('inv_b'), issued('inv_c', '2026-11-20', 'invoice')]);
  assert.deepEqual([statusOf(ok), ok.checked], ['ok', 2]);
  assert.deepEqual(codes(check('A1', [issued('inv_d', '2026-11-20'), issued('inv_e', '2026-11-27')])), ['fail:draw-unanswered', 'waiting:draw-waiting']);
  assert.deepEqual(codes(check('A1', [issued('inv_f', '2026-11-20', 'invoice'), failed('inv_f')])), ['fail:draw-not-autogiro']);
});

test('S2: a proposal is decided or returned; an open one waits, an unknown return fails', () => {
  const proposed = (proposalId: string) => ev('claim.decision_proposed', 'clm_1', { claimId: 'clm_1', proposalId, action: 'accept', payout: 3000000, currency: 'SEK' });
  const decided = () => ev('claim.decided', 'clm_1', { claimId: 'clm_1', decisionId: 'dec_1', seq: 1, payout: 3000000, currency: 'SEK' });
  const returned = (proposalId: string) => ev('claim.proposal_returned', 'clm_1', { claimId: 'clm_1', proposalId });
  assert.equal(statusOf(check('S2', [proposed('prp_1'), decided(), proposed('prp_2'), returned('prp_2')])), 'ok');
  assert.deepEqual(codes(check('S2', [proposed('prp_1')])), ['waiting:proposal-open']);
  assert.deepEqual(codes(check('S2', [returned('prp_9')])), ['fail:proposal-unknown']);
});

test('S3: each rise has one order with the rise and each fall a reduction; a wrong or missing one fails', () => {
  const decided = (seq: number, payout: number, receivedAt = LONG_AGO) => ev('claim.decided', 'clm_1', { claimId: 'clm_1', decisionId: `dec_${seq}`, seq, payout, currency: 'SEK' }, { receivedAt });
  const ordered = (seq: number, amount: number) => ev('claim.payout_ordered', 'clm_1', { claimId: 'clm_1', payoutOrderId: `po_${seq}`, decisionId: `dec_${seq}`, policyId: 'pol_1', amount, currency: 'SEK' });
  const reduced = (seq: number, amount: number) => ev('claim.payout_reduced', 'clm_1', { claimId: 'clm_1', payoutReductionId: `pr_${seq}`, decisionId: `dec_${seq}`, policyId: 'pol_1', amount, currency: 'SEK' });
  // 0 → 5 000 → 8 000 → 6 000: orders of 5 000 and 3 000, and a reduction of 2 000.
  assert.equal(statusOf(check('S3', [decided(1, 500000), ordered(1, 500000), decided(2, 800000), ordered(2, 300000), decided(3, 600000), reduced(3, 200000)])), 'ok');
  assert.deepEqual(codes(check('S3', [decided(1, 500000), ordered(1, 500000), decided(2, 800000), ordered(2, 800000)])), ['fail:wrong-amount']);
  assert.deepEqual(codes(check('S3', [decided(1, 500000), ordered(1, 500000), ordered(1, 500000)])), ['fail:several']);
  assert.deepEqual(codes(check('S3', [decided(1, 0), ordered(1, 100)])), ['fail:unexpected']);
  assert.deepEqual(codes(check('S3', [decided(1, 500000, JUST_NOW)])), ['waiting:missing']);
  assert.deepEqual(codes(check('S3', [decided(2, 500000)])), ['fail:decision-missing']);
});

test('M1: a notice is sent by its last day, after Petvold made its document; otherwise it fails', () => {
  const created = (dueBy: string, documentMaker = 'insurer') => ev('notice.created', 'ntc_1', { noticeId: 'ntc_1', noticeType: 'policy-confirmation', dueBy, documentMaker });
  const made = () => ev('notice.document_made', 'ntc_1', { noticeId: 'ntc_1', documentId: 'doc_1' });
  const delivered = () => ev('notice.delivered', 'ntc_1', { noticeId: 'ntc_1', deliveryId: 'dlv_1', channel: 'digital-mailbox' });
  assert.equal(statusOf(check('M1', [created('2026-11-30'), delivered()])), 'ok');
  assert.equal(statusOf(check('M1', [created('2026-11-30', 'petvold'), made(), delivered()])), 'ok');
  assert.deepEqual(codes(check('M1', [created('2026-12-02')])), ['waiting:notice-open']);
  assert.deepEqual(codes(check('M1', [created('2026-11-28')])), ['fail:notice-not-sent']);
  assert.deepEqual(codes(check('M1', [created('2026-11-30', 'petvold'), delivered()])), ['fail:document-missing']);
});

test('events are put in the order Petvold made them, not the order received', () => {
  // The renewal arrives first, but was made after the policy.
  const renewal = ev('policy.renewed', 'pol_1', { policyId: 'pol_1', termNo: 2, startDate: '2027-01-01', endDate: '2028-01-01', premium: SEK(1) }, { time: '2026-11-02T00:00:00Z' });
  const policy = issued('pol_1');
  policy.event.time = '2026-11-01T00:00:00Z';
  assert.equal(statusOf(check('P2', [renewal, policy])), 'ok');
});
