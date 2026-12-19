/** Unpaid, overdue premium offset against a claim's payout (ADR 0040, punkt 8, UTB-10). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BILLING_MARKET_RULES, BillingService, InMemoryBillingStore, type SourceEvent } from '../src/index.ts';

function setup(o: { offsetUnpaidPremium?: boolean; marketAllows?: boolean } = {}) {
  let n = 0;
  const store = new InMemoryBillingStore();
  const service = new BillingService({
    store,
    products: {
      billing: async () => ({
        market: 'SE',
        currency: 'SEK',
        paymentIntervals: ['year', 'month'],
        defaultPaymentInterval: 'month',
        installmentFee: 0,
        invoiceLeadDays: 20,
        offsetUnpaidPremium: o.offsetUnpaidPremium ?? true,
      }),
    },
    policies: { policyholderOn: async () => 'pty_anna' },
    rules: { SE: { ...BILLING_MARKET_RULES.SE!, offsetUnpaidPremium: o.marketAllows ?? true } },
    clock: { now: () => '2026-12-20T09:30:00.000Z' },
    ids: { next: (p) => `${p}_${++n}` },
  });
  return { service, store };
}

const issued: SourceEvent = {
  id: 'pev_issue',
  type: 'policy.issued',
  policyId: 'pol_1',
  occurredAt: '2026-11-21T10:00:00.000Z',
  data: { transactionId: 'ptx_1', policyholderPartyId: 'pty_anna', productVersion: 'P@1', startDate: '2026-12-01', endDate: '2027-12-01', premium: { amount: 480_000, currency: 'SEK' } },
};

const order = (amount: number, onDate = '2026-12-20', orderId = 'po_1') => ({
  orderId,
  claimId: 'clm_1',
  decisionId: 'dec_1',
  policyId: 'pol_1',
  partyId: 'pty_anna',
  market: 'SE',
  currency: 'SEK',
  amount,
  onDate,
});

/** The December invoice, due on 5 December at the latest, unpaid. */
async function unpaidDecember(s: ReturnType<typeof setup>) {
  await s.service.handlePolicyEvent(issued);
  await s.service.invoicingRun({ market: 'SE', onDate: '2026-11-22', dryRun: false }, 'scheduler');
  const [dec] = await s.service.invoices({});
  assert.ok(dec && dec.dueDate < '2026-12-20', JSON.stringify(dec?.dueDate));
  return dec;
}

test('an overdue invoice is paid by an offset against the payout, once, with premium.offset and invoice.paid', async () => {
  const s = setup();
  const dec = await unpaidDecember(s);
  const offset = await s.service.offsetPayout(order(320_000));
  assert.ok(offset);
  assert.deepEqual([offset.amount, offset.payoutAmount, offset.accountId, offset.invoices], [dec.total, 320_000, dec.accountId, [{ invoiceId: dec.id, invoiceNo: dec.number, amount: dec.total }]]);
  const after = await s.service.invoice(dec.id);
  assert.deepEqual([after.status, after.open], ['paid', 0]);
  assert.deepEqual((await s.service.account(dec.accountId)).balance, { open: 0, credit: 0 }, 'the offset is no credit');

  const events = await s.store.pendingEvents(100);
  const made = events.find((e) => e.type === 'premium.offset');
  assert.deepEqual([made?.offsetId, made?.data.amount, made?.data.payoutAmount, made?.data.claimId, made?.data.payoutOrderId], [offset.id, dec.total, 320_000, 'clm_1', 'po_1']);
  const paid = events.find((e) => e.type === 'invoice.paid' && e.invoiceId === dec.id);
  assert.deepEqual([paid?.data.paidWith, paid?.data.offsetId], ['payout-offset', offset.id]);

  assert.deepEqual(await s.service.offsetPayout(order(320_000)), offset, 'the same order again gives the same offset');
  assert.equal((await s.store.pendingEvents(100)).filter((e) => e.type === 'premium.offset').length, 1);
  assert.equal(await s.service.offsetPayout(order(320_000, '2026-12-20', 'po_2')), null, 'nothing is owed any more');
  assert.deepEqual(await s.service.payoutOffsets({ claimId: 'clm_1' }), [offset]);
});

test('a payout smaller than what is owed is all offset, and the invoice is partly paid', async () => {
  const s = setup();
  const dec = await unpaidDecember(s);
  const offset = await s.service.offsetPayout(order(10_000));
  assert.equal(offset?.amount, 10_000);
  const after = await s.service.invoice(dec.id);
  assert.deepEqual([after.status, after.paid, after.open], ['partly-paid', 10_000, dec.total - 10_000]);
  assert.ok(!(await s.store.pendingEvents(100)).some((e) => e.type === 'invoice.paid'), 'not paid yet');
});

test('nothing is offset when the market or the product does not allow it, or nothing is overdue', async () => {
  for (const s of [setup({ offsetUnpaidPremium: false }), setup({ marketAllows: false })]) {
    const dec = await unpaidDecember(s);
    assert.equal(await s.service.offsetPayout(order(320_000)), null);
    assert.equal((await s.service.invoice(dec.id)).status, 'open');
  }
  const s = setup();
  const dec = await unpaidDecember(s);
  assert.equal(await s.service.offsetPayout(order(320_000, dec.dueDate)), null, 'not overdue on its due date');
  assert.equal(await s.service.offsetPayout({ ...order(320_000), partyId: 'pty_bo' }), null, 'someone else has no account');
  assert.equal(await s.service.offsetPayout({ ...order(320_000), market: 'DE' }), null, 'no rules for the market');
});
