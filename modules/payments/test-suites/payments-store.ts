/** The PaymentsStore contract, run against every implementation. */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { PayoutConflictError, succeeded, type AutogiroFile, type Collection, type Mandate, type PayeeAccount, type Payment, type PaymentsStore, type Payout } from '../src/index.ts';

export function paymentOf(n = 1, o: Partial<Payment> = {}): Payment {
  return {
    id: `pay_${n}`,
    direction: 'incoming',
    status: 'succeeded',
    provider: 'fake',
    providerRef: `fb_${n}`,
    market: 'SE',
    currency: 'SEK',
    amount: 41_200,
    reference: '202600000121',
    bookedOn: '2026-12-01',
    receivedAt: `2026-12-01T10:00:0${n}.000Z`,
    ...o,
  };
}

export function paymentsStoreSuite(name: string, make: () => Promise<{ store: PaymentsStore }>): void {
  describe(name, () => {
    test('a payment is stored with its event, and read back', async () => {
      const { store } = await make();
      const p = paymentOf(1);
      assert.equal(await store.addPayment(p, succeeded('evt_1', p)), true);
      assert.deepEqual(await store.payment('pay_1'), p);
      assert.deepEqual(await store.byProviderRef('fake', 'fb_1'), p);
      assert.equal(await store.payment('pay_x'), null);
      const [e] = await store.pendingEvents(10);
      assert.equal(e?.type, 'payment.succeeded');
      assert.equal(e?.paymentId, 'pay_1');
      assert.deepEqual(e?.data, { direction: 'incoming', provider: 'fake', amount: 41_200, currency: 'SEK', reference: '202600000121', bookedOn: '2026-12-01' });
      assert.equal(typeof e?.sequence, 'number');
    });

    test('the same payment from the provider is stored once, with one event', async () => {
      const { store } = await make();
      await store.addPayment(paymentOf(1), succeeded('evt_1', paymentOf(1)));
      const again = paymentOf(2, { providerRef: 'fb_1' });
      assert.equal(await store.addPayment(again, succeeded('evt_2', again)), false);
      assert.equal((await store.payments({})).length, 1);
      assert.equal((await store.pendingEvents(10)).length, 1);
      // Another provider may use the same id.
      const other = paymentOf(3, { provider: 'bankfile', providerRef: 'fb_1' });
      assert.equal(await store.addPayment(other, succeeded('evt_3', other)), true);
    });

    test('payments are filtered and come oldest first', async () => {
      const { store } = await make();
      for (const p of [paymentOf(3, { market: 'FI', currency: 'EUR', reference: null }), paymentOf(1), paymentOf(2, { reference: '202600000220' })]) {
        await store.addPayment(p, succeeded(`evt_${p.id}`, p));
      }
      assert.deepEqual((await store.payments({})).map((p) => p.id), ['pay_1', 'pay_2', 'pay_3']);
      assert.deepEqual((await store.payments({ market: 'SE' })).map((p) => p.id), ['pay_1', 'pay_2']);
      assert.deepEqual((await store.payments({ reference: '202600000220' })).map((p) => p.id), ['pay_2']);
      assert.equal((await store.payment('pay_3'))?.reference, null);
    });

    test('published events are not pending', async () => {
      const { store } = await make();
      for (const n of [1, 2]) await store.addPayment(paymentOf(n), succeeded(`evt_${n}`, paymentOf(n)));
      await store.markPublished(['evt_1'], '2026-12-01T11:00:00.000Z');
      assert.deepEqual((await store.pendingEvents(10)).map((e) => e.id), ['evt_2']);
    });

    test('payee accounts are added, never changed, and read oldest first', async () => {
      const { store } = await make();
      await store.addPayeeAccount(payeeAccountOf(1));
      await store.addPayeeAccount(payeeAccountOf(2, { method: 'iban', details: { iban: 'SE4550000000058398257466' } }));
      assert.deepEqual((await store.payeeAccounts({ partyId: 'pty_anna' })).map((a) => a.id), ['pya_1', 'pya_2']);
      assert.deepEqual(await store.payeeAccount('pya_2'), payeeAccountOf(2, { method: 'iban', details: { iban: 'SE4550000000058398257466' } }));
      assert.deepEqual(await store.payeeAccounts({ partyId: 'pty_x' }), []);
    });

    test("payout files are kept, read newest first, and emptied once when a payee in them is erased", async () => {
      const { store } = await make();
      await store.addPayeeAccount(payeeAccountOf(1));
      await store.addPayout(payoutOf(1), { status: 'pending', at: '2026-12-01T10:00:00.000Z', by: 'payments', payeeAccountId: 'pya_1' }, []);
      const f = (n: number, payoutIds: string[]) => ({ id: `pof_${n}`, provider: 'bank-file', market: 'SE', currency: 'SEK', executionDate: '2026-12-01', payoutIds, total: 1_234_500, sha256: String(n).repeat(64).slice(0, 64), createdBy: 'ekonomi@example.test', createdAt: `2026-12-0${n}T10:00:00.000Z`, content: `<Document n="${n}"/>` });
      await store.addPayoutFile(f(1, ['pyo_1']));
      await store.addPayoutFile(f(2, ['pyo_other']));
      assert.deepEqual((await store.payoutFiles({ provider: 'bank-file', market: 'SE' })).map((x) => x.id), ['pof_2', 'pof_1']);
      assert.deepEqual(await store.payoutFile('pof_1'), f(1, ['pyo_1']));
      assert.equal(await store.erasePayoutFiles('pty_anna'), 1);
      assert.equal(await store.erasePayoutFiles('pty_anna'), 0, 'once');
      assert.equal((await store.payoutFile('pof_1'))?.content, null);
      assert.equal((await store.payoutFile('pof_2'))?.content, '<Document n="2"/>', "another payee's file is kept");
      assert.equal(await store.payoutFile('pof_x'), null);
    });

    test('payment files are kept and read newest first, by provider', async () => {
      const { store } = await make();
      const f = (n: number, provider = 'bank-file') => ({ id: `pfl_${n}`, provider, sha256: String(n).repeat(64).slice(0, 64), size: 100 + n, importedBy: 'ekonomi@example.test', importedAt: `2026-12-0${n}T10:00:00.000Z`, received: n, duplicates: 0, paymentIds: [`pay_${n}`] });
      await store.addPaymentFile(f(1));
      await store.addPaymentFile(f(2));
      await store.addPaymentFile(f(3, 'other'));
      assert.deepEqual((await store.paymentFiles({ provider: 'bank-file' })).map((x) => x.id), ['pfl_2', 'pfl_1']);
      assert.deepEqual((await store.paymentFiles({}))[0], f(3, 'other'));
    });

    test("a party's payee accounts are erased once, the rows kept for the payouts, and are read no more", async () => {
      const { store } = await make();
      await store.addPayeeAccount(payeeAccountOf(1));
      await store.addPayeeAccount(payeeAccountOf(2));
      await store.addPayeeAccount(payeeAccountOf(3, { partyId: 'pty_bo' }));
      assert.equal(await store.erasePayeeAccounts('pty_anna', '2026-12-01T10:00:00.000Z'), 2);
      assert.equal(await store.erasePayeeAccounts('pty_anna', '2026-12-02T10:00:00.000Z'), 0, 'again: nothing left');
      assert.deepEqual(await store.payeeAccounts({ partyId: 'pty_anna' }), []);
      assert.equal(await store.payeeAccount('pya_1'), null);
      assert.deepEqual((await store.payeeAccounts({ partyId: 'pty_bo' })).map((a) => a.id), ['pya_3'], "another party's are left");
    });

    test('a payout is stored once per order, moves step by step, and its events go out', async () => {
      const { store } = await make();
      await store.addPayeeAccount(payeeAccountOf(1));
      assert.equal(await store.addPayout(payoutOf(1), { status: 'awaiting-details', at: '2026-12-01T10:00:00.000Z', by: 'payments' }, []), true);
      assert.equal(await store.addPayout(payoutOf(2, { orderId: 'ord_1' }), { status: 'pending', at: '2026-12-01T10:00:00.000Z', by: 'payments' }, []), false, 'one per order');
      await store.addPayoutStep('pyo_1', 2, { status: 'pending', at: '2026-12-01T11:00:00.000Z', by: 'payments', payeeAccountId: 'pya_1' }, []);
      await assert.rejects(store.addPayoutStep('pyo_1', 2, { status: 'held', at: '2026-12-01T11:00:00.000Z', by: 'payments' }, []), (e) => e instanceof PayoutConflictError);
      await assert.rejects(store.addPayoutStep('pyo_1', 4, { status: 'paid', at: '2026-12-01T11:00:00.000Z', by: 'fake' }, []), (e) => e instanceof PayoutConflictError, 'no gaps');
      const event = { id: 'evt_pyo', type: 'payout.paid' as const, payoutId: 'pyo_1', market: 'SE', occurredAt: '2026-12-01T11:00:01.000Z', data: { amount: 100 } };
      await store.addPayoutStep('pyo_1', 3, { status: 'paid', at: '2026-12-01T11:00:01.000Z', by: 'fake', payeeAccountId: 'pya_1', providerRef: 'fake-pyo_1', note: 'ok' }, [event]);
      const p = await store.payout('pyo_1');
      assert.equal(p?.status, 'paid');
      assert.deepEqual(p?.steps.map((x) => x.status), ['awaiting-details', 'pending', 'paid']);
      assert.deepEqual(p?.steps[2], { status: 'paid', at: '2026-12-01T11:00:01.000Z', by: 'fake', payeeAccountId: 'pya_1', providerRef: 'fake-pyo_1', note: 'ok' });
      const pending = await store.pendingEvents(10);
      assert.deepEqual(pending.map((e) => [e.type, e.payoutId, e.paymentId]), [['payout.paid', 'pyo_1', undefined]]);
      await store.addPayout(payoutOf(3, { claimId: 'clm_2', createdAt: '2026-12-02T10:00:00.000Z', offset: { id: 'pof_1', amount: 400 } }), { status: 'held', at: '2026-12-02T10:00:00.000Z', by: 'payments' }, []);
      assert.deepEqual((await store.payouts({ status: 'held' })).map((x) => [x.id, x.offset]), [['pyo_3', { id: 'pof_1', amount: 400 }]], 'with the offset billing made');
      assert.equal((await store.payout('pyo_1'))?.offset, undefined);
      assert.deepEqual((await store.payouts({ claimId: 'clm_1' })).map((x) => x.id), ['pyo_1']);
      assert.deepEqual((await store.payouts({ partyId: 'pty_anna' })).map((x) => x.id), ['pyo_1', 'pyo_3']);
      assert.equal(await store.payout('pyo_x'), null);
    });

    test('clinic accounts and payouts are kept apart from the parties\'', async () => {
      const { store } = await make();
      await store.addPayeeAccount(payeeAccountOf(1));
      await store.addPayeeAccount(payeeAccountOf(2, { partyId: undefined, clinicId: 'clinic_001' } as never));
      assert.deepEqual((await store.payeeAccounts({ clinicId: 'clinic_001' })).map((a) => [a.id, a.clinicId, a.partyId]), [['pya_2', 'clinic_001', undefined]]);
      assert.deepEqual((await store.payeeAccounts({ partyId: 'pty_anna' })).map((a) => a.id), ['pya_1']);
      await store.addPayout({ ...payoutOf(1), partyId: undefined, clinicId: 'clinic_001' } as never, { status: 'awaiting-details', at: '2026-12-01T10:00:00.000Z', by: 'payments' }, []);
      const [p] = await store.payouts({ clinicId: 'clinic_001' });
      assert.deepEqual([p?.clinicId, p?.partyId], ['clinic_001', undefined]);
      assert.deepEqual(await store.payouts({ partyId: 'pty_anna' }), []);
    });

    test('an agreement is stored, ended once, and read back', async () => {
      const { store } = await make();
      const a = { id: 'cag_1', clinicId: 'clinic_001', market: 'SE', validFrom: '2026-01-01', createdBy: 'x', createdAt: '2026-01-01T10:00:00.000Z' };
      await store.addAgreement(a);
      await store.addAgreement({ ...a, id: 'cag_2', clinicId: 'clinic_002', validTo: '2027-01-01', createdAt: '2026-01-01T10:00:01.000Z' });
      assert.deepEqual(await store.agreement('cag_1'), a);
      const ended = { validTo: '2026-06-01', by: 'y', at: '2026-05-01T10:00:00.000Z', reason: 'Left' };
      await store.endAgreement('cag_1', ended);
      await assert.rejects(store.endAgreement('cag_1', ended), (e) => e instanceof PayoutConflictError);
      assert.deepEqual((await store.agreement('cag_1'))?.ended, ended);
      assert.deepEqual((await store.agreements({ clinicId: 'clinic_002' })).map((x) => [x.id, x.validTo]), [['cag_2', '2027-01-01']]);
      assert.deepEqual((await store.agreements({})).map((x) => x.id), ['cag_1', 'cag_2']);
    });

    test('mandates: stored and read back, cancelled once, erased with the party, and the payer number series counts (ADR 0042)', async () => {
      const { store } = await make();
      const first = await store.nextPayerNumber();
      assert.equal(await store.nextPayerNumber(), first + 1);
      const m = (n: number, o: Partial<Mandate> = {}): Mandate => ({
        id: `mnd_${n}`,
        partyId: 'pty_anna',
        payerAccountId: 'bac_1',
        market: 'SE',
        scheme: 'autogiro',
        payerNumber: '0000000000000018',
        account: { clearing: '8327', account: '9417628' },
        source: 'channel',
        signedAt: '2026-12-01T09:00:00.000Z',
        documentId: 'doc_1',
        status: 'pending',
        createdAt: '2026-12-01T10:00:00.000Z',
        createdBy: 'channel',
        ...o,
      });
      await store.addMandate(m(1));
      await store.addMandate(m(2, { partyId: 'pty_bo', payerAccountId: 'bac_2', payerNumber: '0000000000000026', source: 'paper', documentId: undefined }));
      assert.deepEqual(await store.mandate('mnd_1'), m(1));
      assert.equal(await store.mandate('mnd_x'), null);
      assert.deepEqual((await store.mandates({ partyId: 'pty_anna' })).map((x) => x.id), ['mnd_1']);
      assert.deepEqual((await store.mandates({ payerAccountId: 'bac_2' })).map((x) => x.id), ['mnd_2']);
      const cancellation = { reason: 'payer-request' as const, effectiveDate: '2026-12-01', by: 'clerk', at: '2026-12-01T11:00:00.000Z' };
      await store.cancelMandate('mnd_1', cancellation);
      assert.deepEqual((await store.mandate('mnd_1'))?.cancellation, cancellation);
      await assert.rejects(store.cancelMandate('mnd_1', cancellation), PayoutConflictError);
      assert.equal(await store.eraseMandates('pty_anna', '2026-12-02T10:00:00.000Z'), 1);
      assert.equal(await store.eraseMandates('pty_anna', '2026-12-03T10:00:00.000Z'), 0, 'again: nothing left');
      const erased = await store.mandate('mnd_1');
      assert.deepEqual([erased?.account, erased?.erasedAt, erased?.payerNumber], [{ clearing: '', account: '' }, '2026-12-02T10:00:00.000Z', '0000000000000018']);
      assert.deepEqual((await store.mandate('mnd_2'))?.account, { clearing: '8327', account: '9417628' }, "another party's is left");
    });

    test('draws: one per invoice, cancelled once; Autogiro files kept newest first and erased with a party (ADR 0042)', async () => {
      const { store } = await make();
      await store.addMandate({
        id: 'mnd_9', partyId: 'pty_anna', payerAccountId: 'bac_1', market: 'SE', scheme: 'autogiro', payerNumber: '0000000000000018',
        account: { clearing: '8327', account: '9417628' }, source: 'paper', signedAt: '2026-11-30T15:00:00.000Z', status: 'active', createdAt: '2026-11-30T16:00:00.000Z', createdBy: 'clerk',
      });
      const c = (n: number, o: Partial<Collection> = {}): Collection => ({
        id: `col_${n}`, invoiceId: `inv_${n}`, payerAccountId: 'bac_1', partyId: 'pty_anna', market: 'SE', currency: 'SEK', amount: 41_200,
        dueDate: '2026-12-26', paymentDate: '2026-12-28', reference: `20260000012${n}`, mandateId: 'mnd_9', payerNumber: '0000000000000018',
        sourceEventId: `evt_${n}`, createdAt: `2026-12-01T10:0${n}:00.000Z`, ...o,
      });
      assert.equal(await store.addCollection(c(1)), true);
      assert.equal(await store.addCollection(c(9, { invoiceId: 'inv_1' })), false, 'one draw per invoice');
      const { mandateId: _m, payerNumber: _p, ...withoutMandate } = c(2);
      const failed: Collection = { ...withoutMandate, result: { status: 'failed', code: 'no-mandate', at: '2026-12-01T10:02:00.000Z' } };
      await store.addCollection(failed);
      assert.deepEqual(await store.collection('col_1'), c(1));
      assert.deepEqual(await store.collection('col_2'), failed);
      assert.deepEqual((await store.collections({ payerAccountId: 'bac_1' })).map((x) => x.id), ['col_1', 'col_2']);
      assert.deepEqual((await store.collections({ invoiceId: 'inv_2' })).map((x) => x.id), ['col_2']);
      await store.cancelCollection('col_1', { at: '2026-12-02T10:00:00.000Z', reason: 'Paid' });
      await assert.rejects(store.cancelCollection('col_1', { at: '2026-12-02T10:00:00.000Z', reason: 'Paid' }), PayoutConflictError);
      await assert.rejects(store.cancelCollection('col_2', { at: '2026-12-02T10:00:00.000Z', reason: 'Paid' }), PayoutConflictError, 'not with a result');

      const f = (n: number, o: Partial<AutogiroFile> = {}): AutogiroFile => ({
        id: `agf_${n}`, mandateIds: ['mnd_9'], mandateCancellationIds: [], collectionIds: ['col_1'], collectionCancellationIds: [], partyIds: ['pty_anna'],
        sha256: 'a'.repeat(64), createdBy: 'job', createdAt: `2026-12-0${n}T10:00:00.000Z`, content: '01…', ...o,
      });
      await store.addAutogiroFile(f(1));
      await store.addAutogiroFile(f(2, { partyIds: ['pty_bo'], mandateIds: [] }));
      assert.deepEqual((await store.autogiroFiles()).map((x) => x.id), ['agf_2', 'agf_1']);
      assert.deepEqual(await store.autogiroFile('agf_1'), f(1));
      assert.equal(await store.eraseAutogiroFiles('pty_anna'), 1);
      assert.equal(await store.eraseAutogiroFiles('pty_anna'), 0);
      assert.deepEqual([(await store.autogiroFile('agf_1'))?.content, (await store.autogiroFile('agf_2'))?.content], [null, '01…']);
    });

    test("Bankgirot's answers: a mandate's status and a draw's result with their events, and each report once (ADR 0042)", async () => {
      const { store } = await make();
      await store.addMandate({
        id: 'mnd_7', partyId: 'pty_anna', payerAccountId: 'bac_1', market: 'SE', scheme: 'autogiro', payerNumber: '0000000000000018',
        account: { clearing: '8327', account: '9417628' }, source: 'paper', signedAt: '2026-11-30T15:00:00.000Z', status: 'pending', createdAt: '2026-11-30T16:00:00.000Z', createdBy: 'clerk',
      });
      const at = '2026-12-02T10:00:00.000Z';
      await store.setMandateStatus('mnd_7', 'rejected', '04/23', [{ id: 'pev_m', type: 'mandate.ended', mandateId: 'mnd_7', market: 'SE', occurredAt: at, data: { status: 'rejected' } }]);
      assert.deepEqual([(await store.mandate('mnd_7'))?.status, (await store.mandate('mnd_7'))?.statusCode], ['rejected', '04/23']);
      await store.addCollection({
        id: 'col_7', invoiceId: 'inv_7', payerAccountId: 'bac_1', partyId: 'pty_anna', market: 'SE', currency: 'SEK', amount: 41_200, dueDate: '2026-12-28', paymentDate: '2026-12-28',
        reference: '202600000121', mandateId: 'mnd_7', payerNumber: '0000000000000018', sourceEventId: 'evt_7', createdAt: at,
      });
      await store.setCollectionResult('col_7', { status: 'retrying', code: 'status-9', at }, []);
      await store.setCollectionResult('col_7', { status: 'failed', code: 'status-1', at }, [{ id: 'pev_c', type: 'collection.failed', collectionId: 'col_7', market: 'SE', occurredAt: at, data: { code: 'status-1' } }]);
      await assert.rejects(store.setCollectionResult('col_7', { status: 'paid', at }, []), PayoutConflictError, 'a final answer stays');
      assert.deepEqual((await store.collection('col_7'))?.result, { status: 'failed', code: 'status-1', at });
      assert.deepEqual((await store.pendingEvents(10)).map((e) => [e.type, e.mandateId ?? e.collectionId]), [['mandate.ended', 'mnd_7'], ['collection.failed', 'col_7']]);
      const report = {
        id: 'agr_1', kind: 'payment-specification' as const, writtenOn: '2026-12-28', sha256: 'c'.repeat(64), importedBy: 'job', importedAt: at,
        outcome: { mandates: { activated: 0, rejected: 0, cancelled: 0, unknown: 0 }, collections: { paid: 1, failed: 0, retrying: 0, unknown: 0 }, paymentIds: ['pay_1'], refunds: [] },
      };
      assert.equal(await store.addAutogiroReport(report), true);
      assert.equal(await store.addAutogiroReport({ ...report, id: 'agr_2' }), false, 'the same checksum');
      assert.deepEqual(await store.autogiroReports(), [report]);
    });

    test("a payment is reversed once, with its event; the payment never changes (ADR 0042)", async () => {
      const { store } = await make();
      const p = paymentOf(1);
      await store.addPayment(p, succeeded('evt_1', p));
      const r = { paymentId: p.id, amount: p.amount, reasonCode: '02', reversedOn: '2027-01-12', at: '2027-01-12T10:00:00.000Z' };
      const e = { id: 'pev_rev', type: 'payment.reversed' as const, paymentId: p.id, market: 'SE', occurredAt: r.at, data: { amount: p.amount } };
      assert.equal(await store.addReversal(r, [e]), true);
      assert.equal(await store.addReversal(r, [{ ...e, id: 'pev_rev2' }]), false);
      assert.deepEqual(await store.reversal(p.id), r);
      assert.deepEqual(await store.payment(p.id), p);
      assert.deepEqual((await store.pendingEvents(10)).map((x) => x.type), ['payment.succeeded', 'payment.reversed']);
    });
  });
}

export function payeeAccountOf(n: number, o: Partial<PayeeAccount> = {}): PayeeAccount {
  return { id: `pya_${n}`, partyId: 'pty_anna', market: 'SE', method: 'se-bank', details: { clearing: '8327', account: '9412345678' }, createdAt: `2026-11-30T10:00:0${n}.000Z`, createdBy: 'kundservice@example.test', ...o } as PayeeAccount;
}

export function payoutOf(n: number, o: Partial<Payout> = {}): Payout {
  return {
    id: `pyo_${n}`,
    purpose: 'claim',
    orderId: `ord_${n}`,
    claimId: 'clm_1',
    decisionId: 'dec_1',
    policyId: 'pol_1',
    market: 'SE',
    currency: 'SEK',
    amount: 1_234_500,
    partyId: 'pty_anna',
    provider: 'fake',
    sourceEventId: `cev_${n}`,
    createdAt: `2026-12-01T10:00:0${n}.000Z`,
    ...o,
  } as Payout;
}
