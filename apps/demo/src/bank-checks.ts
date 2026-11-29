/**
 * The checks of money that need the fake bank (docs/teknik/demotjanst.md,
 * phase 3): what the bank sent, the events, and Petvold's payments, received
 * payments and payouts as its API gives them. Pure, like checks.ts.
 *
 * B3: each payment the bank sent reaches Petvold, its billing and its events;
 *     a whole payment with the invoice's reference pays the invoice.
 * B4: each payout order is paid out once, with its amount.
 * B8: the bank and Petvold agree on every payment and payout.
 */
import { settled } from './bank.ts';
import { compareEvents, type CheckResult, type Finding, type Reason } from './checks.ts';
import { shortType } from './cloud-event.ts';
import type { Got, Payment, Payout, ReceivedPayment } from './petvold.ts';
import type { BankPayment, StoredEvent } from './store.ts';

export interface PetvoldMoney {
  payments: Payment[];
  received: ReceivedPayment[];
  payouts: Payout[];
}

export interface BankCheckInput {
  events: StoredEvent[];
  sent: BankPayment[];
  /** Petvold's money, or why the demo could not read it; null without a token for reading. */
  petvold: Got<PetvoldMoney> | null;
  now: Date;
  waitMs: number;
}

type Data = Record<string, unknown>;
const data = (e: StoredEvent) => (e.event.data ?? {}) as Data;
const str = (d: Data, k: string) => (typeof d[k] === 'string' ? (d[k] as string) : undefined);

/** Kinds where the whole open amount with the invoice's reference is sent. */
const PAYS_IN_FULL = new Set(['pay', 'over', 'twice']);

export function bankChecks(input: BankCheckInput): CheckResult[] {
  const now = input.now.getTime();
  const pending = (since: string): Finding['status'] => (now - Date.parse(since) < input.waitMs ? 'waiting' : 'fail');
  const events = [...input.events].sort(compareEvents);
  const of = (type: string) => events.filter((e) => shortType(e.event.type) === type);
  const f = (object: string, status: Finding['status'], at: string, reason: Reason, eventId?: string): Finding => ({ object, status, reason, at, ...(eventId ? { eventId } : {}) });

  // B4, from the events alone.
  const b4: CheckResult = { id: 'B4', checked: 0, findings: [] };
  const paid = of('payout.paid').filter((e) => data(e).purpose !== 'premium-refund');
  const failed = of('payout.failed');
  for (const order of of('claim.payout_ordered')) {
    b4.checked++;
    const d = data(order);
    const id = str(d, 'payoutOrderId') ?? '';
    const claim = str(d, 'claimId') ?? order.event.subject;
    const found = paid.filter((e) => data(e).orderId === id);
    if (found.length > 1) b4.findings.push(f(claim, 'fail', found[1]!.event.time, { code: 'paid-twice', orderId: id, n: found.length }, found[1]!.id));
    else if (found.length === 1 && data(found[0]!).amount !== d.amount) {
      b4.findings.push(f(claim, 'fail', found[0]!.event.time, { code: 'paid-other-amount', orderId: id, amount: Number(data(found[0]!).amount), expected: Number(d.amount), currency: str(d, 'currency') ?? '' }, found[0]!.id));
    } else if (!found.length) {
      const failure = failed.find((e) => data(e).orderId === id);
      // A payout waits for the customer's account details or a release, which takes a person: no limit.
      b4.findings.push(failure ? f(claim, 'fail', failure.event.time, { code: 'payout-failed', orderId: id }, failure.id) : f(claim, 'waiting', order.event.time, { code: 'not-paid-yet', orderId: id }, order.id));
    }
  }

  const b3: CheckResult = { id: 'B3', checked: input.sent.length, findings: [] };
  const b8: CheckResult = { id: 'B8', checked: 0, findings: [] };
  for (const p of input.sent) {
    const object = p.invoiceId ?? p.partyId;
    if (p.answer === null) b3.findings.push(f(object, pending(p.sentAt), p.sentAt, { code: 'no-answer', paymentId: p.id }));
    else if (!settled(p)) b3.findings.push(f(object, 'fail', p.sentAt, { code: 'refused', paymentId: p.id, status: p.answer }));
  }
  const money = input.petvold;
  if (!money) return [b3, b4, b8];
  if (!money.ok) {
    // Without Petvold's side nothing can be compared; that is a wait, not a fault of Petvold's.
    if (input.sent.length || paid.length) b8.findings.push(f('Petvold', 'waiting', input.now.toISOString(), { code: 'petvold-unreachable', message: money.message }));
    return [b3, b4, b8];
  }

  const m = money.value;
  const byRef = new Map(m.payments.map((x) => [x.providerRef, x]));
  const received = new Set(m.received.map((x) => x.paymentId));
  const succeeded = new Set(of('payment.succeeded').map((e) => str(data(e), 'paymentId') ?? e.event.subject));
  const invoicePaid = new Set(of('invoice.paid').map((e) => e.event.subject));
  for (const p of input.sent.filter(settled)) {
    const object = p.invoiceId ?? p.partyId;
    const x = byRef.get(p.id);
    const reason = !x
      ? { code: 'payment-missing', paymentId: p.id }
      : !succeeded.has(x.id)
        ? { code: 'event-missing', paymentId: x.id }
        : !received.has(x.id)
          ? { code: 'not-in-billing', paymentId: x.id }
          : PAYS_IN_FULL.has(p.kind) && p.reference && p.invoiceId && !invoicePaid.has(p.invoiceId)
            ? { code: 'invoice-not-paid', paymentId: x.id }
            : null;
    if (reason) b3.findings.push(f(object, pending(p.sentAt), p.sentAt, reason));
    // B8: Petvold has the payment with the amount the bank sent.
    b8.checked++;
    if (x && x.amount !== p.amount) b8.findings.push(f(p.partyId, 'fail', p.sentAt, { code: 'payment-amount-differs', paymentId: p.id, bank: p.amount, petvold: x.amount, currency: p.currency }));
  }

  // B8: each payout the bank was told of is paid in Petvold with that amount, and each paid one reached the bank.
  const paidEvents = new Map(of('payout.paid').map((e) => [e.event.subject, e]));
  for (const x of m.payouts) {
    const e = paidEvents.get(x.id);
    const owner = x.clinicId ?? x.partyId ?? x.id;
    if (x.status !== 'paid') {
      if (e) b8.findings.push(f(owner, 'fail', e.event.time, { code: 'payout-not-paid-in-petvold', payoutId: x.id, status: x.status }, e.id));
      continue;
    }
    b8.checked++;
    const at = x.steps.at(-1)?.at ?? x.createdAt;
    if (!e) b8.findings.push(f(owner, pending(at), at, { code: 'payout-not-in-bank', payoutId: x.id }));
    else if (data(e).amount !== x.amount) b8.findings.push(f(owner, 'fail', e.event.time, { code: 'payout-amount-differs', payoutId: x.id, bank: Number(data(e).amount), petvold: x.amount, currency: x.currency }, e.id));
  }
  const known = new Set(m.payouts.map((x) => x.id));
  for (const [id, e] of paidEvents) if (!known.has(id)) b8.findings.push(f(str(data(e), 'clinicId') ?? str(data(e), 'partyId') ?? id, 'fail', e.event.time, { code: 'payout-unknown-in-petvold', payoutId: id }, e.id));
  return [b3, b4, b8];
}
