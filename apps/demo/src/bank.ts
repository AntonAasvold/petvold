/**
 * The fake bank (docs/teknik/demotjanst.md, the section on the bank). It plays the
 * customers' bank: a customer pays an invoice, too little, too much, without
 * a reference or twice, and the bank tells Petvold as the fake adapter's
 * notification, signed with the shared secret (modules/payments/src/fake.ts).
 * Payouts come the other way: Petvold's fake adapter pays at once, and the
 * bank sees it in payout.paid.
 *
 * The accounts are not stored: a balance is the start balance, less what the
 * bank sent for the customer, plus the payouts in the events.
 */
import { randomUUID } from 'node:crypto';
import { shortType } from './cloud-event.ts';
import { sign } from './signature.ts';
import type { BankPayment, StoredEvent } from './store.ts';

export const BANK_KINDS = ['pay', 'short', 'over', 'no-reference', 'twice'] as const;
export type BankKind = (typeof BANK_KINDS)[number];

export const NOTIFICATION_SCHEMA = 'petvold-fake-bank.v1';

/** The invoice as the bank needs it to pay. */
export interface InvoiceToPay {
  id: string;
  partyId: string;
  market: string;
  currency: string;
  /** Still to pay, in minor units. */
  open: number;
  reference: string;
}

/** Overpaying adds 100 in the currency's main unit, e.g. 100 kr. */
const OVER = 10_000;

/** The payments for a customer's action on an invoice, without ids and times. */
export function paymentsFor(kind: BankKind, inv: InvoiceToPay): { amount: number; reference: string | null }[] {
  switch (kind) {
    case 'pay':
      return [{ amount: inv.open, reference: inv.reference }];
    case 'short':
      return [{ amount: Math.max(1, Math.floor(inv.open / 2)), reference: inv.reference }];
    case 'over':
      return [{ amount: inv.open + OVER, reference: inv.reference }];
    case 'no-reference':
      return [{ amount: inv.open, reference: null }];
    case 'twice':
      return [
        { amount: inv.open, reference: inv.reference },
        { amount: inv.open, reference: inv.reference },
      ];
  }
}

export interface BankApi {
  /** Petvold's address, where /provider-notifications/fake is. */
  baseUrl: string;
  /** The fake adapter's secret, PETVOLD_FAKE_BANK_SECRET in Petvold. */
  secret: string;
  fetch?: typeof fetch;
}

/** Makes the bank's payments for an action, ready to store and send. */
export function makePayments(kind: BankKind, inv: InvoiceToPay, now: Date, bookedOn: string): BankPayment[] {
  const notificationId = `fbn_${randomUUID().replaceAll('-', '')}`;
  return paymentsFor(kind, inv).map((p) => ({
    id: `fb_${randomUUID().replaceAll('-', '')}`,
    partyId: inv.partyId,
    invoiceId: inv.id,
    kind,
    market: inv.market,
    currency: inv.currency,
    amount: p.amount,
    reference: p.reference,
    bookedOn,
    sentAt: now.toISOString(),
    notificationId,
    answer: null,
  }));
}

/** Sends the payments as one notification; Petvold's status, or null if it did not answer. */
export async function send(api: BankApi, payments: BankPayment[], now: Date): Promise<number | null> {
  const body = JSON.stringify({
    schema: NOTIFICATION_SCHEMA,
    payments: payments.map((p) => ({ id: p.id, market: p.market, currency: p.currency, amount: p.amount, reference: p.reference, bookedOn: p.bookedOn })),
  });
  const id = payments[0]!.notificationId;
  const ts = Math.floor(now.getTime() / 1000);
  try {
    const res = await (api.fetch ?? fetch)(`${api.baseUrl.replace(/\/$/, '')}/provider-notifications/fake`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'webhook-id': id, 'webhook-timestamp': String(ts), 'webhook-signature': sign(api.secret, id, ts, body) },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    await res.text();
    return res.status;
  } catch {
    return null;
  }
}

export interface Movement {
  at: string;
  /** Out of the customer's account (a payment) or in (a payout). */
  amount: number;
  currency: string;
  text: 'payment' | 'payout' | 'refund';
  ref: string;
}

export interface BankAccount {
  /** A party id, a clinic id, or 'insurer'. */
  owner: string;
  kind: 'customer' | 'clinic' | 'insurer';
  currency: string;
  balance: number;
  paid: number;
  received: number;
  movements: Movement[];
}

/** Whether a payment left the account: Petvold took the notification. */
export const settled = (p: BankPayment) => p.answer !== null && p.answer >= 200 && p.answer < 300;

/** The accounts with their movements, from what the bank sent and the payouts in the events. */
export function accounts(events: StoredEvent[], sent: BankPayment[], startBalance: number): BankAccount[] {
  const byOwner = new Map<string, BankAccount>();
  const account = (owner: string, kind: BankAccount['kind'], currency: string) => {
    const key = `${owner} ${currency}`;
    let a = byOwner.get(key);
    if (!a) {
      a = { owner, kind, currency, balance: kind === 'customer' ? startBalance : 0, paid: 0, received: 0, movements: [] };
      byOwner.set(key, a);
    }
    return a;
  };
  for (const p of sent) {
    if (!settled(p)) continue;
    const a = account(p.partyId, 'customer', p.currency);
    a.balance -= p.amount;
    a.paid += p.amount;
    a.movements.push({ at: p.sentAt, amount: -p.amount, currency: p.currency, text: 'payment', ref: p.id });
    const insurer = account('insurer', 'insurer', p.currency);
    insurer.balance += p.amount;
    insurer.received += p.amount;
  }
  for (const e of events) {
    if (shortType(e.event.type) !== 'payout.paid') continue;
    const d = (e.event.data ?? {}) as Record<string, unknown>;
    const amount = Number.isInteger(d.amount) ? (d.amount as number) : 0;
    const currency = typeof d.currency === 'string' ? d.currency : '';
    const clinic = typeof d.clinicId === 'string' ? d.clinicId : undefined;
    const party = typeof d.partyId === 'string' ? d.partyId : undefined;
    if (!amount || !currency || (!clinic && !party)) continue;
    const a = clinic ? account(clinic, 'clinic', currency) : account(party!, 'customer', currency);
    a.balance += amount;
    a.received += amount;
    a.movements.push({ at: e.event.time, amount, currency, text: d.purpose === 'premium-refund' ? 'refund' : 'payout', ref: e.event.subject });
    const insurer = account('insurer', 'insurer', currency);
    insurer.balance -= amount;
    insurer.paid += amount;
  }
  for (const a of byOwner.values()) a.movements.sort((x, y) => Date.parse(y.at) - Date.parse(x.at));
  return [...byOwner.values()].sort((a, b) => (a.kind === b.kind ? a.owner.localeCompare(b.owner) : a.kind === 'insurer' ? -1 : b.kind === 'insurer' ? 1 : a.kind.localeCompare(b.kind)));
}

/** Petvold's runs the bank's page can start, so a demo need not wait for the night (ADR 0037). */
export const BANK_JOBS = ['billing.invoicing', 'billing.dunning', 'billing.credits'] as const;
export type BankJob = (typeof BANK_JOBS)[number];

/** The bank's automatic mode: pay each invoice on its due date, and leave out a share of them. */
export interface AutoMode {
  enabled: boolean;
  /** 0–100: the share of invoices that are never paid. */
  skipPercent: number;
}

export const AUTO_SETTING = 'bankAuto';

/** Whether automatic mode leaves an invoice unpaid: the same answer for the same invoice every time. */
export function skipped(invoiceId: string, skipPercent: number): boolean {
  let h = 0;
  for (const c of invoiceId) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % 100 < skipPercent;
}

/** The invoices automatic mode pays today: due, still open, not paid by the bank before, and not left out. */
export function dueToPay<T extends { id: string; dueDate: string; open: number }>(invoices: T[], sent: BankPayment[], today: string, skipPercent: number): T[] {
  const touched = new Set(sent.map((p) => p.invoiceId));
  return invoices.filter((i) => i.open > 0 && i.dueDate <= today && !touched.has(i.id) && !skipped(i.id, skipPercent));
}
