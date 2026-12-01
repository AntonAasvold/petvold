/** How a payer account pays: invoice or Autogiro (ADR 0042, punkt 1 and 4). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BillingError, BillingService, InMemoryBillingStore, type SourceEvent } from '../src/index.ts';

function setup(active: boolean) {
  let n = 0;
  const store = new InMemoryBillingStore();
  const product = { market: 'SE', currency: 'SEK', paymentIntervals: ['month' as const], defaultPaymentInterval: 'month' as const, installmentFee: 0, invoiceLeadDays: 20 };
  const service = new BillingService({
    store,
    products: { billing: async () => product },
    policies: { policyholderOn: async () => 'pty_anna' },
    clock: { now: () => '2026-11-21T09:30:00.000Z' },
    ids: { next: (p) => `${p}_${++n}` },
    mandates: { hasActiveMandate: async (id) => active && id === 'bac_1' },
  });
  return { service, store };
}

const issued: SourceEvent = {
  id: 'pev_1',
  type: 'policy.issued',
  policyId: 'pol_1',
  occurredAt: '2026-11-21T09:00:00.000Z',
  data: { transactionId: 'ptx_1', policyholderPartyId: 'pty_anna', productVersion: 'SE-HUND-BAS@2026.1', startDate: '2026-11-25', endDate: '2027-11-25', premium: { amount: 480_000, currency: 'SEK' } },
};

const rejects = (p: Promise<unknown>, code: string, re: RegExp) => assert.rejects(p, (e: unknown) => e instanceof BillingError && e.code === code && re.test(e.message));

test('autogiro needs an active mandate; the change is kept with who made it and why', async () => {
  const without = setup(false);
  await without.service.handlePolicyEvent(issued);
  await rejects(without.service.changePaymentMethod('bac_1', { paymentMethod: 'autogiro', reason: 'Paper mandate' }, 'clerk'), 'conflict', /no active mandate/);

  const { service } = setup(true);
  await service.handlePolicyEvent(issued);
  await rejects(service.changePaymentMethod('bac_1', { paymentMethod: 'autogiro', reason: ' ' }, 'clerk'), 'validation', /reason/);
  const a = await service.changePaymentMethod('bac_1', { paymentMethod: 'autogiro', reason: 'Paper mandate' }, 'clerk');
  assert.equal(a.paymentMethod, 'autogiro');
  await rejects(service.changePaymentMethod('bac_1', { paymentMethod: 'autogiro', reason: 'Again' }, 'clerk'), 'conflict', /already/);
  await service.changePaymentMethod('bac_1', { paymentMethod: 'invoice', reason: 'The mandate ended' }, 'clerk');
  assert.deepEqual((await service.paymentMethodChanges('bac_1')).map((c) => [c.seq, c.paymentMethod, c.changedBy]), [
    [1, 'autogiro', 'clerk'],
    [2, 'invoice', 'clerk'],
  ]);
});

test('an invoice to an account with autogiro says so, and so does its event', async () => {
  const { service, store } = setup(true);
  await service.handlePolicyEvent(issued);
  await service.changePaymentMethod('bac_1', { paymentMethod: 'autogiro', reason: 'Paper mandate' }, 'clerk');
  const run = await service.invoicingRun({ market: 'SE', onDate: '2026-11-22', dryRun: false }, 'scheduler');
  const inv = await service.invoice(run.invoices[0]!.invoiceId!);
  assert.equal(inv.paymentMethod, 'autogiro');
  const e = (await store.pendingEvents(50)).find((x) => x.type === 'invoice.issued')!;
  assert.deepEqual([e.data.paymentMethod, e.data.accountId, e.data.dueDate, e.data.reference], ['autogiro', 'bac_1', '2026-12-06', inv.reference.value]);
});

test('a mandate that ended at Bankgirot sends an account with autogiro back to invoices, once', async () => {
  const { service } = setup(true);
  await service.handlePolicyEvent(issued);
  await service.changePaymentMethod('bac_1', { paymentMethod: 'autogiro', reason: 'Paper mandate' }, 'clerk');
  const ended = { id: 'pev_9', type: 'mandate.ended', mandateId: 'mnd_1', data: { payerAccountId: 'bac_1', status: 'cancelled', code: '46/02' } };
  const a = await service.handleMandateEvent(ended);
  assert.equal(a?.paymentMethod, 'invoice');
  assert.match((await service.paymentMethodChanges('bac_1')).at(-1)!.reason, /mnd_1 ended at Bankgirot \(cancelled, 46\/02\)/);
  assert.equal(await service.handleMandateEvent(ended), null, 'again: it pays by invoice already');
  assert.equal(await service.handleMandateEvent({ ...ended, type: 'mandate.activated' }), null);
});
