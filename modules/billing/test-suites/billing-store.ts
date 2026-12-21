/** The BillingStore contract, run against every implementation. */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { premiumPlan } from '@petvold/billing-core';
import { InvoiceConflictError, MatchConflictError, type AccountLedger, type BillingEvent, type PaymentMatch, type PaymentReceipt, type BillingStore, type CreditNote, type Invoice, type PayerAccount, type PlanInput, type PayoutOffset, type PlanRecord, type Recovery } from '../src/index.ts';

export function payer(n = 1, o: Partial<PayerAccount> = {}): PayerAccount {
  return { id: `bac_${n}`, partyId: 'pty_anna', market: 'SE', currency: 'SEK', paymentMethod: 'invoice', createdAt: `2026-11-21T10:00:0${n}.000Z`, ...o };
}

const input: PlanInput = { currency: 'SEK', termStart: '2026-12-01', termEnd: '2027-12-01', termPremium: 480_000, interval: 'month', firstPremium: { noticeSentOn: '2026-11-21', payWithinDays: 14 } };

export function planRecord(n = 1, o: Partial<PlanRecord> = {}): PlanRecord {
  return {
    id: `ppl_${n}`,
    accountId: 'bac_1',
    policyId: `pol_${n}`,
    termNo: 1,
    market: 'SE',
    productVersion: 'SE-HUND-BAS@2026.1',
    source: { eventId: `pev_${n}`, eventType: 'policy.issued', occurredAt: '2026-11-21T10:00:00.000Z' },
    input,
    plan: premiumPlan(input),
    invoiceLeadDays: 20,
    createdAt: `2026-11-21T10:00:0${n}.000Z`,
    ...o,
  };
}

/** An invoice with the plan's first installment, or the given seqs. */
export function invoiceOf(id: string, no: number, plan: PlanRecord, seqs = [1], year = 2026): Invoice {
  const lines = plan.plan.installments
    .filter((i) => seqs.includes(i.seq))
    .map((i) => ({ planId: plan.id, policyId: plan.policyId, termNo: plan.termNo, seq: i.seq, periodStart: i.periodStart, periodEnd: i.periodEnd, premium: i.premium, tax: i.tax, fee: i.fee, amount: i.amount }));
  return {
    id,
    number: `SE-${year}-${String(no).padStart(6, '0')}`,
    accountId: plan.accountId,
    partyId: 'pty_anna',
    market: 'SE',
    currency: 'SEK',
    issueDate: '2026-11-21',
    dueDate: '2026-12-05',
    reference: { type: 'ocr', value: `${year}${String(no).padStart(6, '0')}${no % 10}` },
    lines,
    total: lines.reduce((s, l) => s + l.amount, 0),
    createdBy: 'scheduler',
    createdAt: `2026-11-21T11:00:${String((no % 30) + (year - 2026) * 30).padStart(2, '0')}.000Z`,
  };
}

const issued = (i: Invoice): BillingEvent[] => [{ id: `bev_${i.id}`, type: 'invoice.issued', invoiceId: i.id, market: i.market, occurredAt: i.createdAt, data: { invoiceNo: i.number } }];

export function billingStoreSuite(name: string, make: () => Promise<{ store: BillingStore }>) {
  describe(name, () => {
    test('a plan is stored once per event, with the account, and read back as it was', async () => {
      const { store } = await make();
      assert.equal(await store.addPlan(payer(), planRecord()), true);
      assert.equal(await store.addPlan(payer(9, { partyId: 'pty_other' }), planRecord(2, { source: planRecord().source })), false, 'the same event again');
      assert.equal(await store.accountFor('pty_other', 'SE', 'SEK'), null, 'no account from a repeated event');
      assert.deepEqual(await store.account('bac_1'), payer());
      assert.deepEqual(await store.plans({ policyId: 'pol_1' }), [planRecord()]);
    });

    test('an imported payer is stored at once, with its open invoice outside the series, and only once (ADR 0049)', async () => {
      const { store } = await make();
      const plan = planRecord(1, { source: { eventId: 'import:pol_1:1', eventType: 'import', occurredAt: '2026-11-21T10:00:00.000Z' } });
      const old: Invoice = { ...invoiceOf('inv_old', 0, plan, []), number: 'OLD-9911', reference: { type: 'ocr', value: '99110000017' }, total: 35_000, imported: { source: 'payers B-501' } };
      await store.importAccount(payer(), [plan], [old]);
      assert.deepEqual(await store.account('bac_1'), payer());
      assert.deepEqual(await store.plans({ policyId: 'pol_1' }), [plan]);
      assert.deepEqual(await store.invoice('inv_old'), old);
      assert.equal((await store.invoiceByReference('SE', '99110000017'))?.id, 'inv_old');
      await assert.rejects(store.importAccount(payer(2, { partyId: 'pty_bo' }), [], [{ ...old, id: 'inv_old2', accountId: 'bac_2' }]), InvoiceConflictError, 'the reference is taken');
      assert.equal(await store.account('bac_2'), null, 'nothing of it stored');
      // The series is untouched: the first invoice made here is number 1.
      const made = await store.addInvoice('SE', 2026, (no) => invoiceOf('inv_new', no, plan), () => []);
      assert.equal(made.number, 'SE-2026-000001');
    });

    test('the payment method changes with its history, and an invoice keeps the one it was made with (ADR 0042)', async () => {
      const { store } = await make();
      await store.addPlan(payer(), planRecord());
      const change = { accountId: 'bac_1', seq: 1, paymentMethod: 'autogiro' as const, reason: 'Paper mandate', changedBy: 'clerk', changedAt: '2026-11-21T12:00:00.000Z' };
      await store.changePaymentMethod(change);
      assert.equal((await store.account('bac_1'))?.paymentMethod, 'autogiro');
      await assert.rejects(store.changePaymentMethod({ ...change, paymentMethod: 'invoice' }), InvoiceConflictError);
      assert.deepEqual(await store.paymentMethodChanges('bac_1'), [change]);
      const inv = { ...invoiceOf('inv_ag', 1, planRecord()), paymentMethod: 'autogiro' as const };
      await store.addInvoice('SE', 2026, () => inv, (i) => issued(i));
      assert.equal((await store.invoice('inv_ag'))?.paymentMethod, 'autogiro');
    });

    test('one account per party, market and currency: a second plan joins it', async () => {
      const { store } = await make();
      await store.addPlan(payer(), planRecord());
      await store.addPlan(payer(2), planRecord(2, { accountId: 'bac_2' }));
      await store.addPlan(payer(3, { currency: 'EUR', market: 'FI' }), planRecord(3, { accountId: 'bac_3', market: 'FI' }));
      assert.deepEqual((await store.accounts({ partyId: 'pty_anna' })).map((a) => a.id), ['bac_1', 'bac_3']);
      assert.deepEqual((await store.accounts({ market: 'FI' })).map((a) => a.id), ['bac_3']);
      assert.deepEqual((await store.plans({ accountId: 'bac_1' })).map((p) => p.id), ['ppl_1', 'ppl_2']);
      assert.equal((await store.plans({ policyId: 'pol_2' }))[0]!.accountId, 'bac_1');
      assert.deepEqual(await store.accountFor('pty_anna', 'FI', 'EUR'), payer(3, { currency: 'EUR', market: 'FI' }));
      assert.equal(await store.account('bac_2'), null);
    });

    test('invoices: numbers in an unbroken series per market and year, each installment once, events with them', async () => {
      const { store } = await make();
      await store.addPlan(payer(), planRecord());
      await store.addPlan(payer(), planRecord(2));
      const p1 = planRecord();
      const p2 = { ...planRecord(2), accountId: 'bac_1' };
      const a = await store.addInvoice('SE', 2026, (no) => invoiceOf('inv_a', no, p1, [1, 2]), issued);
      const b = await store.addInvoice('SE', 2026, (no) => invoiceOf('inv_b', no, p2), issued);
      assert.deepEqual([a.number, b.number], ['SE-2026-000001', 'SE-2026-000002']);
      assert.deepEqual(await store.invoice('inv_a'), invoiceOf('inv_a', 1, p1, [1, 2]));
      await assert.rejects(store.addInvoice('SE', 2026, (no) => invoiceOf('inv_c', no, p1, [2, 3]), issued), InvoiceConflictError);
      assert.equal(await store.invoice('inv_c'), null);
      // The refused invoice took no number.
      assert.equal((await store.addInvoice('SE', 2026, (no) => invoiceOf('inv_d', no, p1, [3]), issued)).number, 'SE-2026-000003');
      let no2027 = 0;
      await store.addInvoice('SE', 2027, (no) => ((no2027 = no), invoiceOf('inv_e', no, p1, [4], 2027)), issued);
      assert.equal(no2027, 1, 'a new year starts over');
      const seqs = await store.invoicedSeqs(['ppl_1', 'ppl_2', 'ppl_x']);
      assert.deepEqual([[...seqs.get('ppl_1')!].sort(), [...seqs.get('ppl_2')!], seqs.has('ppl_x')], [[1, 2, 3, 4], [1], false]);
      assert.deepEqual((await store.invoices({ policyId: 'pol_2' })).map((i) => i.id), ['inv_b']);
      assert.deepEqual((await store.invoices({ accountId: 'bac_1' })).map((i) => i.id), ['inv_a', 'inv_b', 'inv_d', 'inv_e']);
      const events = await store.pendingEvents(10);
      assert.deepEqual(events.map((e) => [e.type, e.invoiceId]), [['invoice.issued', 'inv_a'], ['invoice.issued', 'inv_b'], ['invoice.issued', 'inv_d'], ['invoice.issued', 'inv_e']]);
      assert.ok(events.every((e, i) => i === 0 || e.sequence! > events[i - 1]!.sequence!));
      await store.markPublished(['bev_inv_a'], '2026-11-21T12:00:00.000Z');
      assert.deepEqual((await store.pendingEvents(10)).map((e) => e.invoiceId), ['inv_b', 'inv_d', 'inv_e']);
    });

    test('an adjustment: plans that replace others, a new account, credit notes from the invoice series, once per event', async () => {
      const { store } = await make();
      await store.addPlan(payer(), planRecord());
      const p1 = planRecord();
      await store.addInvoice('SE', 2026, (no) => invoiceOf('inv_a', no, p1, [1, 2]), issued);
      const replacing: PlanRecord = { ...planRecord(5, { policyId: 'pol_1' }), source: { eventId: 'pev_x', eventType: 'policy.transferred', occurredAt: '2027-05-20T10:00:00.000Z' }, replaces: 'ppl_1', adjustment: { kind: 'transfer-from', transactionId: 'ptx_x', from: '2027-06-01', premium: -240_000, tax: 0 }, plan: { ...p1.plan, installments: [] } };
      const bo = payer(6, { partyId: 'pty_bo' });
      const theirs: PlanRecord = { ...planRecord(6, { policyId: 'pol_1', accountId: 'bac_6' }), source: replacing.source, adjustment: { kind: 'transfer-to', transactionId: 'ptx_x', from: '2027-06-01', premium: 240_000, tax: 0 } };
      const credit = { id: 'crn_1', kind: 'credit' as const, invoiceId: 'inv_a', accountId: 'bac_1', partyId: 'pty_anna', market: 'SE', currency: 'SEK', issueDate: '2027-05-20', lines: [{ planId: 'ppl_1', policyId: 'pol_1', seq: 2, amount: 10_000 }], total: 10_000, source: { eventId: 'pev_x', eventType: 'policy.transferred' }, createdAt: '2027-05-20T10:00:01.000Z' };
      const numbered = (c: Omit<CreditNote, 'number'>, no: number): CreditNote => ({ ...c, number: `SE-2027-${String(no).padStart(6, '0')}` });
      const credited = (cs: CreditNote[]): BillingEvent[] => cs.map((c) => ({ id: `bev_${c.id}`, type: 'invoice.credited', invoiceId: c.invoiceId, market: 'SE', occurredAt: c.createdAt, data: { creditNoteNo: c.number } }));
      assert.equal(await store.addAdjustment({ market: 'SE', year: 2027, accounts: [bo], plans: [replacing, theirs], credits: [credit] }, numbered, credited), true);
      assert.equal(await store.addAdjustment({ market: 'SE', year: 2027, accounts: [bo], plans: [replacing, theirs], credits: [credit] }, numbered, credited), false, 'the same event again');
      assert.deepEqual((await store.plans({ policyId: 'pol_1' })).map((p) => [p.id, p.replaces ?? null, p.adjustment?.kind ?? null]), [['ppl_1', null, null], ['ppl_5', 'ppl_1', 'transfer-from'], ['ppl_6', null, 'transfer-to']]);
      assert.deepEqual(await store.account('bac_6'), bo);
      assert.deepEqual(await store.creditNotes({ invoiceId: 'inv_a' }), [numbered(credit, 1)]);
      assert.deepEqual(await store.creditNote('crn_1'), numbered(credit, 1));
      assert.deepEqual((await store.creditNotes({ policyId: 'pol_1' })).map((c) => c.id), ['crn_1']);
      assert.deepEqual((await store.pendingEvents(10)).map((e) => e.type), ['invoice.issued', 'invoice.credited']);
      const again = { ...replacing, id: 'ppl_7', source: { ...replacing.source, eventId: 'pev_y' } };
      await assert.rejects(store.addAdjustment({ market: 'SE', year: 2027, accounts: [], plans: [again], credits: [] }, numbered, credited), InvoiceConflictError, 'a plan is replaced once');
    });

    test('plans come oldest first', async () => {
      const { store } = await make();
      await store.addPlan(payer(), planRecord(2, { policyId: 'pol_1', termNo: 2, createdAt: '2026-11-21T10:00:05.000Z' }));
      await store.addPlan(payer(), planRecord(1, { createdAt: '2026-11-21T10:00:01.000Z' }));
      assert.deepEqual((await store.plans({ policyId: 'pol_1' })).map((p) => p.termNo), [1, 2]);
    });

    test('a payment is received once, matched with its allocations and events, and read back', async () => {
      const { store } = await make();
      await store.addPlan(payer(), planRecord());
      const inv = await store.addInvoice('SE', 2026, (no) => invoiceOf('inv_a', no, planRecord(), [1, 2]), () => []);
      assert.deepEqual(await store.invoiceByReference('SE', inv.reference.value), inv);
      assert.equal(await store.invoiceByReference('FI', inv.reference.value), null);

      const match: PaymentMatch = { paymentId: 'pay_1', accountId: 'bac_1', invoiceId: inv.id, how: 'reference', matchedBy: 'billing', matchedAt: '2026-12-01T10:00:00.000Z' };
      let seen: AccountLedger | null = null;
      const plan = (ledger: AccountLedger) => {
        seen = ledger;
        return {
          allocations: [{ paymentId: 'pay_1', invoiceId: inv.id, accountId: 'bac_1', amount: 10_000 }],
          events: [{ id: 'bev_paid', type: 'invoice.paid' as const, invoiceId: inv.id, market: 'SE', occurredAt: match.matchedAt, data: { paymentId: 'pay_1' } }],
        };
      };
      assert.equal(await store.addReceipt(receipt(1), { match, plan }), true);
      assert.deepEqual(seen!.invoices.map((i) => i.id), [inv.id], 'the plan sees the account');
      assert.equal(await store.addReceipt(receipt(1, { sourceEventId: 'pmev_again' }), { match, plan }), false, 'once');
      assert.deepEqual(await store.receipt('pay_1'), { receipt: receipt(1), match, allocations: [{ paymentId: 'pay_1', invoiceId: inv.id, accountId: 'bac_1', amount: 10_000 }] });
      assert.deepEqual((await store.pendingEvents(50)).filter((e) => e.type === 'invoice.paid').map((e) => e.id), ['bev_paid']);
      const ledger = await store.ledger('bac_1');
      assert.equal(ledger.received, receipt(1).amount);
      assert.deepEqual(ledger.allocations.map((a) => a.amount), [10_000]);
      assert.deepEqual((await store.allocations({ accountId: 'bac_1' })).length, 1);
      assert.deepEqual(await store.allocations({ accountId: 'bac_x' }), []);
    });

    test("a reversal is kept once with its event, and the ledger takes back what the payment paid (ADR 0042)", async () => {
      const { store } = await make();
      await store.addPlan(payer(), planRecord());
      const inv = await store.addInvoice('SE', 2026, (no) => invoiceOf('inv_r', no, planRecord()), () => []);
      const match: PaymentMatch = { paymentId: 'pay_1', accountId: 'bac_1', invoiceId: inv.id, how: 'reference', matchedBy: 'billing', matchedAt: '2026-12-01T10:00:00.000Z' };
      await store.addReceipt(receipt(1), { match, plan: () => ({ allocations: [{ paymentId: 'pay_1', invoiceId: inv.id, accountId: 'bac_1', amount: 10_000 }], events: [] }) });
      const reversal = { paymentId: 'pay_1', accountId: 'bac_1', amount: receipt(1).amount, reason: 'Reversed', reversedOn: '2027-01-12', allocations: [{ invoiceId: inv.id, amount: 10_000 }], at: '2027-01-12T10:00:00.000Z', sourceEventId: 'pev_r' };
      const event = { id: 'bev_rr', type: 'receipt.reversed' as const, paymentId: 'pay_1', market: 'SE', occurredAt: reversal.at, data: { amount: reversal.amount } };
      assert.equal(await store.addReversal(reversal, [event]), true);
      assert.equal(await store.addReversal({ ...reversal, sourceEventId: 'pev_r2' }, [{ ...event, id: 'bev_rr2' }]), false, 'once');
      assert.deepEqual(await store.reversal('pay_1'), reversal);
      assert.equal(await store.reversal('pay_x'), null);
      const ledger = await store.ledger('bac_1');
      assert.equal(ledger.received, 0);
      assert.deepEqual(ledger.allocations.map((a) => a.amount).sort((x, y) => x - y), [-10_000, 10_000]);
      assert.deepEqual((await store.pendingEvents(50)).filter((e) => e.type === 'receipt.reversed').map((e) => [e.id, e.paymentId]), [['bev_rr', 'pay_1']]);
    });

    test('an unmatched payment waits, is matched once, and the filters find it', async () => {
      const { store } = await make();
      await store.addPlan(payer(), planRecord());
      await store.addInvoice('SE', 2026, (no) => invoiceOf('inv_a', no, planRecord()), () => []);
      assert.equal(await store.addReceipt(receipt(1, { reference: null }), null), true);
      assert.equal(await store.addReceipt(receipt(2, { market: 'FI', currency: 'EUR', receivedAt: '2026-12-01T09:00:02.000Z' }), null), true);
      assert.deepEqual((await store.receipts({ unmatched: true })).map((r) => r.receipt.paymentId), ['pay_1', 'pay_2']);
      assert.deepEqual((await store.receipts({ market: 'FI' })).map((r) => r.receipt.paymentId), ['pay_2']);
      assert.equal((await store.receipt('pay_1'))?.match, null);

      const match: PaymentMatch = { paymentId: 'pay_1', accountId: 'bac_1', how: 'manual', matchedBy: 'finance@example.test', matchedAt: '2026-12-02T10:00:00.000Z', note: 'Named the policy' };
      await store.addMatch(match, () => ({ allocations: [{ paymentId: 'pay_1', invoiceId: 'inv_a', accountId: 'bac_1', amount: 500 }], events: [] }));
      await assert.rejects(store.addMatch({ ...match, matchedBy: 'other' }, () => ({ allocations: [], events: [] })), (e) => e instanceof MatchConflictError);
      assert.deepEqual((await store.receipt('pay_1'))?.match, match);
      assert.deepEqual((await store.receipts({ unmatched: false })).map((r) => r.receipt.paymentId), ['pay_1']);
      assert.deepEqual((await store.receipts({ accountId: 'bac_1' })).map((r) => r.receipt.paymentId), ['pay_1']);
      assert.equal((await store.ledger('bac_1')).received, receipt(1).amount);
    });

    test('dunning steps are added in order, once each, with their events', async () => {
      const { store } = await make();
      await store.addPlan(payer(), planRecord());
      const inv = await store.addInvoice('SE', 2026, (no) => invoiceOf('inv_a', no, planRecord()), () => []);
      assert.deepEqual((await store.dunning([inv.id, 'inv_x'])).get('inv_x'), []);
      const overdue = { id: 'bev_overdue', type: 'invoice.overdue' as const, invoiceId: inv.id, market: 'SE', occurredAt: '2026-12-12T04:00:00.000Z', data: { reminderNo: 1 } };
      await store.addDunningStep(inv.id, 1, { step: 'reminded', on: '2026-12-12', at: '2026-12-12T04:00:00.000Z', by: 'scheduler' }, [overdue]);
      await assert.rejects(store.addDunningStep(inv.id, 1, { step: 'reminded', on: '2026-12-12', at: '2026-12-12T04:00:00.000Z', by: 'scheduler' }, []), (e) => e instanceof InvoiceConflictError);
      await assert.rejects(store.addDunningStep(inv.id, 3, { step: 'reminded', on: '2026-12-12', at: '2026-12-12T04:00:00.000Z', by: 'scheduler' }, []), (e) => e instanceof InvoiceConflictError, 'no gaps');
      const noticed = {
        step: 'cancellation-noticed' as const,
        on: '2026-12-26',
        at: '2026-12-26T04:00:00.000Z',
        by: 'scheduler',
        cancellations: [{ policyId: 'pol_1', transactionId: 'ptx_9', effectiveDate: '2027-01-09' }],
        skipped: [{ policyId: 'pol_2', reason: 'Already cancelled' }],
      };
      await store.addDunningStep(inv.id, 2, noticed, []);
      await store.addDunningStep(inv.id, 3, { step: 'cancellation-void-failed', on: '2027-01-02', at: '2027-01-02T10:00:00.000Z', by: 'billing', policyId: 'pol_1', transactionId: 'ptx_9', reason: 'Not the latest' }, []);
      const steps = (await store.dunning([inv.id])).get(inv.id)!;
      assert.deepEqual(steps, [
        { step: 'reminded', on: '2026-12-12', at: '2026-12-12T04:00:00.000Z', by: 'scheduler' },
        noticed,
        { step: 'cancellation-void-failed', on: '2027-01-02', at: '2027-01-02T10:00:00.000Z', by: 'billing', policyId: 'pol_1', transactionId: 'ptx_9', reason: 'Not the latest' },
      ]);
      assert.deepEqual((await store.pendingEvents(50)).filter((e) => e.type === 'invoice.overdue').map((e) => e.id), ['bev_overdue']);
    });

    test('credit is used and paid back under the account, with its events, and the ledger sees it', async () => {
      const { store } = await make();
      await store.addPlan(payer(), planRecord());
      const inv = await store.addInvoice('SE', 2026, (no) => invoiceOf('inv_a', no, planRecord()), () => []);
      let seen: AccountLedger | null = null;
      await store.settleCredit('bac_1', (l) => {
        seen = l;
        return {
          applications: [{ id: 'cap_1', accountId: 'bac_1', invoiceId: inv.id, amount: 500, at: '2026-12-01T04:30:00.000Z', by: 'scheduler' }],
          refunds: [{ id: 'ref_1', accountId: 'bac_1', partyId: 'pty_anna', market: 'SE', currency: 'SEK', amount: 700, reason: 'requested', note: 'Phone', at: '2026-12-01T04:30:00.000Z', by: 'kundservice' }],
          events: [{ id: 'bev_ref', type: 'refund.ordered', refundId: 'ref_1', market: 'SE', occurredAt: '2026-12-01T04:30:00.000Z', data: { amount: 700 } }],
        };
      });
      assert.deepEqual(seen!.creditApplications, [], 'the plan sees the ledger before');
      const ledger = await store.ledger('bac_1');
      assert.deepEqual(ledger.creditApplications.map((a) => [a.id, a.invoiceId, a.amount]), [['cap_1', inv.id, 500]]);
      assert.equal(ledger.refunded, 700);
      assert.deepEqual((await store.creditApplications({ accountId: 'bac_1' })).map((a) => a.id), ['cap_1']);
      assert.deepEqual(await store.refunds({ accountId: 'bac_1' }), [{ id: 'ref_1', accountId: 'bac_1', partyId: 'pty_anna', market: 'SE', currency: 'SEK', amount: 700, reason: 'requested', note: 'Phone', at: '2026-12-01T04:30:00.000Z', by: 'kundservice' }]);
      assert.deepEqual(await store.refunds({ market: 'FI' }), []);
      const [e] = (await store.pendingEvents(50)).filter((x) => x.type === 'refund.ordered');
      assert.deepEqual([e?.refundId, e?.invoiceId], ['ref_1', undefined]);
    });

    test('an offset against a payout is stored once per order, pays the invoice in the ledger, and its events are kept', async () => {
      const { store } = await make();
      await store.addPlan(payer(), planRecord());
      const inv = await store.addInvoice('SE', 2026, (no) => invoiceOf('inv_o', no, planRecord()), () => []);
      const offset: PayoutOffset = {
        id: 'pof_1',
        orderId: 'po_1',
        claimId: 'clm_1',
        decisionId: 'dec_1',
        policyId: 'pol_1',
        partyId: 'pty_anna',
        accountId: 'bac_1',
        market: 'SE',
        currency: 'SEK',
        payoutAmount: 5_000,
        amount: 400,
        invoices: [{ invoiceId: inv.id, invoiceNo: inv.number, amount: 400 }],
        onDate: '2026-12-20',
        at: '2026-12-20T09:30:00.000Z',
      };
      const event: BillingEvent = { id: 'bev_pof', type: 'premium.offset', offsetId: 'pof_1', market: 'SE', occurredAt: offset.at, data: { amount: 400 } };
      assert.equal(await store.addPayoutOffset('po_9', 'bac_1', () => null), null, 'a plan with nothing stores nothing');
      assert.equal(await store.payoutOffset('po_9'), null);
      let seen: AccountLedger | null = null;
      assert.deepEqual(await store.addPayoutOffset('po_1', 'bac_1', (l) => ((seen = l), { offset, events: [event] })), offset);
      assert.deepEqual(seen!.invoices.map((i) => i.id), [inv.id], 'the plan sees the ledger');
      assert.deepEqual(await store.addPayoutOffset('po_1', 'bac_1', () => assert.fail('not planned again')), offset, 'once per order');
      assert.deepEqual(await store.payoutOffset('po_1'), offset);
      assert.deepEqual(await store.payoutOffsets({ claimId: 'clm_1' }), [offset]);
      assert.deepEqual(await store.payoutOffsets({ market: 'FI' }), []);
      const ledger = await store.ledger('bac_1');
      assert.deepEqual(ledger.allocations.filter((a) => a.paymentId === 'pof_1').map((a) => [a.invoiceId, a.amount]), [[inv.id, 400]]);
      assert.equal(ledger.received, 400, 'received like a payment, and all of it paid an invoice');
      const [e] = (await store.pendingEvents(50)).filter((x) => x.type === 'premium.offset');
      assert.deepEqual([e?.offsetId, e?.data.amount], ['pof_1', 400]);
    });

    test('a recovery is stored once per event, decided once under a guard, and an offset lowers the credit', async () => {
      const { store } = await make();
      await store.addPlan(payer(), planRecord());
      const r = (n: number, o: Partial<Recovery> = {}): Recovery => ({ id: `rcv_${n}`, claimId: `clm_${n}`, decisionId: `dec_${n}`, policyId: 'pol_1', partyId: 'pty_anna', accountId: 'bac_1', market: 'SE', currency: 'SEK', amount: 300, sourceEventId: `cev_${n}`, proposedAt: `2026-12-01T10:00:0${n}.000Z`, status: 'proposed', ...o });
      const ev = (x: Recovery, type: 'recovery.proposed' | 'recovery.decided'): BillingEvent => ({ id: `bev_${type}_${x.id}`, type, recoveryId: x.id, market: 'SE', occurredAt: x.proposedAt, data: { amount: x.amount } });
      assert.equal(await store.addRecovery(r(1), [ev(r(1), 'recovery.proposed')]), true);
      assert.equal(await store.addRecovery(r(9, { sourceEventId: 'cev_1' }), []), false, 'the same event again');
      await store.addRecovery(r(2, { accountId: undefined }), [ev(r(2), 'recovery.proposed')]);
      assert.deepEqual(await store.recovery('rcv_1'), r(1));
      assert.equal((await store.recovery('rcv_2'))?.accountId, undefined);

      const decision = { outcome: 'offset' as const, decidedBy: 'ekonomi', decidedAt: '2026-12-01T11:00:00.000Z', note: 'Against credit' };
      let seen: AccountLedger | null = null;
      await assert.rejects(
        store.decideRecovery('rcv_1', decision, [ev(r(1), 'recovery.decided')], { accountId: 'bac_1', check: () => { throw new Error('no credit'); } }),
        /no credit/,
      );
      assert.equal((await store.recovery('rcv_1'))?.status, 'proposed', 'a guard that throws stops it');
      await store.decideRecovery('rcv_1', decision, [ev(r(1), 'recovery.decided')], { accountId: 'bac_1', check: (l) => void (seen = l) });
      assert.equal(seen!.offset, 0, 'the guard sees the ledger before');
      await assert.rejects(store.decideRecovery('rcv_1', { ...decision, outcome: 'recover' }, []), (e) => e instanceof InvoiceConflictError);
      assert.deepEqual(await store.recovery('rcv_1'), { ...r(1), status: 'offset', decision });
      assert.equal((await store.ledger('bac_1')).offset, 300);
      await store.decideRecovery('rcv_2', { outcome: 'write-off', decidedBy: 'chef', decidedAt: '2026-12-01T11:01:00.000Z' }, []);
      assert.deepEqual((await store.recoveries({ status: 'written-off' })).map((x) => x.id), ['rcv_2']);
      assert.deepEqual((await store.recoveries({ status: 'proposed' })).map((x) => x.id), []);
      assert.deepEqual((await store.recoveries({ accountId: 'bac_1' })).map((x) => x.id), ['rcv_1']);
      assert.deepEqual((await store.pendingEvents(50)).filter((e) => e.recoveryId).map((e) => [e.type, e.recoveryId]), [
        ['recovery.proposed', 'rcv_1'],
        ['recovery.proposed', 'rcv_2'],
        ['recovery.decided', 'rcv_1'],
      ]);
    });

    test('a credit proposal is decided once, and a credit note keeps its kind and reason', async () => {
      const { store } = await make();
      await store.addPlan(payer(), planRecord());
      const inv = await store.addInvoice('SE', 2026, (no) => invoiceOf('inv_a', no, planRecord()), () => []);
      const p = { id: 'cpr_1', invoiceId: inv.id, accountId: 'bac_1', market: 'SE', currency: 'SEK', kind: 'write-off' as const, amount: 500, reason: 'Gone', proposedBy: 'a', proposedAt: '2026-12-01T10:00:00.000Z', status: 'proposed' as const };
      await store.addCreditProposal(p);
      await store.addCreditProposal({ ...p, id: 'cpr_2', proposedAt: '2026-12-01T10:00:01.000Z' });
      assert.deepEqual(await store.creditProposal('cpr_1'), p);
      const note: CreditNote = { id: 'crn_m', number: 'x', kind: 'write-off', reason: 'Gone', invoiceId: inv.id, accountId: 'bac_1', partyId: 'pty_anna', market: 'SE', currency: 'SEK', issueDate: '2026-12-01', lines: [{ planId: 'ppl_1', policyId: 'pol_1', seq: 1, amount: 500 }], total: 500, source: { eventId: 'cpr_1', eventType: 'credit-proposal' }, createdAt: '2026-12-01T10:05:00.000Z' };
      await store.addAdjustment({ market: 'SE', year: 2026, accounts: [], plans: [], credits: [note] }, (c, no) => ({ ...c, number: `SE-2026-${String(no).padStart(6, '0')}` }), () => []);
      await store.decideCreditProposal('cpr_1', { status: 'approved', decidedBy: 'b', decidedAt: '2026-12-01T10:05:00.000Z', creditNoteId: 'crn_m' });
      await assert.rejects(store.decideCreditProposal('cpr_1', { status: 'returned', decidedBy: 'c', decidedAt: '2026-12-01T10:06:00.000Z', returnReason: 'no' }), (e) => e instanceof InvoiceConflictError);
      await store.decideCreditProposal('cpr_2', { status: 'returned', decidedBy: 'c', decidedAt: '2026-12-01T10:06:00.000Z', returnReason: 'no' });
      assert.deepEqual(await store.creditProposal('cpr_1'), { ...p, status: 'approved', decidedBy: 'b', decidedAt: '2026-12-01T10:05:00.000Z', creditNoteId: 'crn_m' });
      assert.deepEqual((await store.creditProposals({ status: 'returned' })).map((x) => [x.id, x.returnReason]), [['cpr_2', 'no']]);
      assert.deepEqual((await store.creditProposals({ invoiceId: inv.id })).map((x) => x.id), ['cpr_1', 'cpr_2']);
      const [stored] = await store.creditNotes({ invoiceId: inv.id });
      assert.deepEqual([stored?.kind, stored?.reason], ['write-off', 'Gone']);
    });
  });
}

export function receipt(n: number, o: Partial<PaymentReceipt> = {}): PaymentReceipt {
  return {
    paymentId: `pay_${n}`,
    market: 'SE',
    currency: 'SEK',
    amount: 41_200,
    reference: '202600000121',
    bookedOn: '2026-12-01',
    receivedAt: `2026-12-01T09:00:0${n}.000Z`,
    sourceEventId: `pmev_${n}`,
    ...o,
  };
}
