/**
 * The checks of premiums and the books (docs/teknik/demotjanst.md, phase 3):
 * B1 and B2 over Petvold's premium plans and invoices, B5–B7 over the
 * events. Pure, like checks.ts.
 *
 * B1: each term in the events has a premium plan whose installments add up to the term's premium.
 * B2: each invoice adds up to its lines, each line is an installment of a plan, and the credited
 *     amount is the credit notes in the events.
 * B5: unpaid premium: a reminder, then notice of cancellation, with the market's days; payment
 *     before the cancellation takes effect reverses it.
 * B6: each refund of a payer's credit is paid out once, with its amount.
 * B7: each closed accounting day balances, with every event mapped to an account.
 */
import { compareEvents, type CheckResult, type Finding, type Reason } from './checks.ts';
import { shortType } from './cloud-event.ts';
import type { Got, Invoice, PremiumPlan } from './petvold.ts';
import type { StoredEvent } from './store.ts';

export interface MoneyCheckInput {
  events: StoredEvent[];
  invoices: Got<Invoice[]> | null;
  plans: Got<PremiumPlan[]> | null;
  now: Date;
  waitMs: number;
}

/** Days after the due date for a reminder and for notice of cancellation; Petvold's defaults per market. */
export const DUNNING_DAYS: Record<string, { reminder: number; notice: number }> = { SE: { reminder: 7, notice: 21 } };

type Data = Record<string, unknown>;
const data = (e: StoredEvent) => (e.event.data ?? {}) as Data;
const str = (d: Data, k: string) => (typeof d[k] === 'string' ? (d[k] as string) : undefined);
const num = (d: Data, k: string) => (Number.isInteger(d[k]) ? (d[k] as number) : undefined);
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** The day in Stockholm an event happened, as the scheduler counts days in Sweden. */
const dayOf = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Stockholm' }).format(new Date(iso));

export function moneyChecks(input: MoneyCheckInput): CheckResult[] {
  const now = input.now.getTime();
  const pending = (since: string): Finding['status'] => (now - Date.parse(since) < input.waitMs ? 'waiting' : 'fail');
  const events = [...input.events].sort(compareEvents);
  const of = (type: string) => events.filter((e) => shortType(e.event.type) === type);
  const f = (object: string, status: Finding['status'], e: StoredEvent | null, reason: Reason, at?: string): Finding => ({
    object,
    status,
    reason,
    at: e?.event.time ?? at ?? input.now.toISOString(),
    ...(e ? { eventId: e.id } : {}),
  });
  const unreadable = (g: Got<unknown> | null) => (g && !g.ok ? [f('Petvold', 'waiting', null, { code: 'petvold-unreachable', message: g.message })] : []);

  // B1: the plans for the terms in the events.
  const b1: CheckResult = { id: 'B1', checked: 0, findings: [] };
  const plans = input.plans?.ok ? input.plans.value : null;
  if (plans) {
    for (const e of [...of('policy.issued'), ...of('policy.renewed')]) {
      const d = data(e);
      const policyId = e.event.subject;
      const termNo = shortType(e.event.type) === 'policy.issued' ? 1 : (num(d, 'termNo') ?? 0);
      const premium = (d.premium ?? {}) as Data;
      b1.checked++;
      const plan = plans.find((p) => p.policyId === policyId && p.termNo === termNo);
      if (!plan) {
        b1.findings.push(f(policyId, pending(e.receivedAt), e, { code: 'plan-missing', termNo }));
        continue;
      }
      const sum = plan.plan.installments.reduce((s, i) => s + i.premium, 0);
      const currency = plan.plan.currency;
      if (plan.plan.termPremium !== premium.amount) b1.findings.push(f(policyId, 'fail', e, { code: 'plan-premium-differs', termNo, plan: plan.plan.termPremium, term: Number(premium.amount), currency }));
      else if (sum !== plan.plan.termPremium) b1.findings.push(f(policyId, 'fail', e, { code: 'installments-differ', termNo, sum, premium: plan.plan.termPremium, currency }));
    }
  } else b1.findings.push(...unreadable(input.plans));

  // B2: the invoices against their lines, the plans and the credit notes.
  const b2: CheckResult = { id: 'B2', checked: 0, findings: [] };
  const invoices = input.invoices?.ok ? input.invoices.value : null;
  if (invoices) {
    const credited = new Map<string, number>();
    for (const e of of('invoice.credited')) credited.set(e.event.subject, (credited.get(e.event.subject) ?? 0) + (num(data(e), 'total') ?? 0));
    const installments = new Map<string, number>();
    for (const p of plans ?? []) for (const i of p.plan.installments) installments.set(`${p.id} ${i.seq}`, i.amount);
    for (const inv of invoices) {
      b2.checked++;
      const sum = inv.lines.reduce((s, l) => s + l.amount, 0);
      const r = (reason: Reason) => b2.findings.push(f(inv.id, 'fail', null, reason, inv.createdAt));
      if (sum !== inv.total) r({ code: 'lines-differ', number: inv.number, sum, total: inv.total, currency: inv.currency });
      else if (plans && inv.lines.some((l) => installments.get(`${l.planId} ${l.seq}`) !== l.amount)) r({ code: 'line-not-in-plan', number: inv.number });
      else if ((credited.get(inv.id) ?? 0) !== inv.credited) {
        b2.findings.push(f(inv.id, pending(inv.createdAt), null, { code: 'credited-differs', number: inv.number, events: credited.get(inv.id) ?? 0, invoice: inv.credited, currency: inv.currency }, inv.createdAt));
      }
    }
  } else b2.findings.push(...unreadable(input.invoices));

  // B5: unpaid premium, from the events.
  const b5: CheckResult = { id: 'B5', checked: 0, findings: [] };
  const issued = new Map(of('invoice.issued').map((e) => [e.event.subject, e]));
  const overdue = of('invoice.overdue');
  for (const e of overdue) {
    b5.checked++;
    const d = data(e);
    const days = DUNNING_DAYS[e.event.market];
    const due = str(d, 'dueDate') ?? '';
    if (days && dayOf(e.event.time) < addDays(due, days.reminder)) b5.findings.push(f(e.event.subject, 'fail', e, { code: 'reminded-early', dueDate: due, day: dayOf(e.event.time) }));
  }
  const reinstated = new Set(of('policy.reinstated').map((e) => str(data(e), 'reverses')));
  const paid = of('invoice.paid');
  for (const c of of('policy.cancelled').filter((e) => data(e).reason === 'unpaid-premium')) {
    b5.checked++;
    const policyId = c.event.subject;
    const tx = str(data(c), 'transactionId') ?? '';
    const effective = str(data(c), 'effectiveDate') ?? '';
    // The latest overdue invoice with the policy on it before the notice.
    const reminder = overdue
      .filter((o) => compareEvents(o, c) < 0)
      .filter((o) => {
        const inv = issued.get(o.event.subject);
        const ids = inv ? data(inv).policyIds : undefined;
        return Array.isArray(ids) && ids.includes(policyId);
      })
      .at(-1);
    if (!reminder) {
      b5.findings.push(f(policyId, 'fail', c, { code: 'cancelled-without-reminder' }));
      continue;
    }
    const days = DUNNING_DAYS[c.event.market];
    const due = str(data(reminder), 'dueDate') ?? '';
    if (days && dayOf(c.event.time) < addDays(due, days.notice)) b5.findings.push(f(policyId, 'fail', c, { code: 'noticed-early', dueDate: due, day: dayOf(c.event.time) }));
    // Paid after the notice and before it takes effect: by law the cancellation has no effect.
    const settled = paid.find((p) => p.event.subject === reminder.event.subject && compareEvents(p, c) > 0 && (str(data(p), 'paidOn') ?? '') < effective);
    if (settled && !reinstated.has(tx)) b5.findings.push(f(policyId, pending(settled.receivedAt), settled, { code: 'paid-not-reinstated', paidOn: str(data(settled), 'paidOn') ?? '', effectiveDate: effective }));
  }

  // B6: refunds of credit, paid out once with their amount.
  const b6: CheckResult = { id: 'B6', checked: 0, findings: [] };
  const refundPayouts = of('payout.paid').filter((e) => data(e).purpose === 'premium-refund');
  const failed = of('payout.failed');
  const refunds = of('refund.ordered');
  for (const r of refunds) {
    b6.checked++;
    const d = data(r);
    const id = str(d, 'refundId') ?? r.event.subject;
    const found = refundPayouts.filter((p) => data(p).orderId === id);
    if (found.length > 1) b6.findings.push(f(str(d, 'partyId') ?? id, 'fail', found[1]!, { code: 'refund-paid-twice', refundId: id, n: found.length }));
    else if (found.length === 1 && data(found[0]!).amount !== d.amount) {
      b6.findings.push(f(str(d, 'partyId') ?? id, 'fail', found[0]!, { code: 'refund-paid-other-amount', refundId: id, amount: Number(data(found[0]!).amount), expected: Number(d.amount), currency: str(d, 'currency') ?? '' }));
    } else if (!found.length) {
      const failure = failed.find((p) => data(p).orderId === id);
      b6.findings.push(failure ? f(str(d, 'partyId') ?? id, 'fail', failure, { code: 'refund-failed', refundId: id }) : f(str(d, 'partyId') ?? id, 'waiting', r, { code: 'refund-not-paid-yet', refundId: id }));
    }
  }
  const ordered = new Set(refunds.map((r) => str(data(r), 'refundId') ?? r.event.subject));
  for (const p of refundPayouts) if (!ordered.has(str(data(p), 'orderId') ?? '')) b6.findings.push(f(str(data(p), 'partyId') ?? p.event.subject, pending(p.receivedAt), p, { code: 'refund-unknown', orderId: str(data(p), 'orderId') ?? '' }));

  // B7: the closed days balance.
  const b7: CheckResult = { id: 'B7', checked: 0, findings: [] };
  for (const e of of('accounting.day_closed')) {
    b7.checked++;
    const d = data(e);
    const day = str(d, 'day') ?? e.event.subject;
    const totals = Array.isArray(d.totals) ? (d.totals as Data[]) : [];
    const off = totals.find((t) => t.debit !== t.credit);
    if (off) b7.findings.push(f(day, 'fail', e, { code: 'day-unbalanced', day, debit: Number(off.debit), credit: Number(off.credit), currency: String(off.currency) }));
    const unmapped = Array.isArray(d.unmapped) ? d.unmapped : [];
    if (unmapped.length) b7.findings.push(f(day, 'fail', e, { code: 'day-unmapped', day, n: unmapped.length }));
  }
  return [b1, b2, b5, b6, b7];
}
