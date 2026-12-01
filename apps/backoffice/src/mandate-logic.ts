/**
 * Mandates for Autogiro in the back office (ADR 0042, steg 7d): registering
 * one, typically from paper, and cancelling it. Pure, so it is tested without
 * a browser. The API decides every call; this checks a form before it is sent.
 */

export interface MandateForm {
  payerAccountId: string;
  clearing: string;
  account: string;
  source: 'paper' | 'channel';
  /** datetime-local, when the customer signed it. */
  signedAt: string;
  /** The signed mandate in the archive, e.g. scanned. Optional. */
  documentId: string;
}

export type MandateProblem = 'payerAccount' | 'clearing' | 'account' | 'signedAt' | 'document';

const digits = (s: string) => s.replace(/[\s-]/g, '');

export const emptyMandate = (now: string): MandateForm => ({ payerAccountId: '', clearing: '', account: '', source: 'paper', signedAt: now, documentId: '' });

export function mandateProblems(f: MandateForm, now: string): MandateProblem[] {
  const out: MandateProblem[] = [];
  if (!/^bac_[A-Za-z0-9]+$/.test(f.payerAccountId)) out.push('payerAccount');
  if (!/^[0-9]{4,5}$/.test(digits(f.clearing))) out.push('clearing');
  if (!/^[0-9]{6,12}$/.test(digits(f.account))) out.push('account');
  if (!f.signedAt || f.signedAt > now) out.push('signedAt');
  if (f.documentId.trim() && !/^doc_[A-Za-z0-9]+$/.test(f.documentId.trim())) out.push('document');
  return out;
}

/** The body for POST /v1/mandates. `signedAt` from datetime-local is read in the browser's time zone. */
export function mandateBody(f: MandateForm, partyId: string) {
  return {
    partyId,
    payerAccountId: f.payerAccountId,
    market: 'SE',
    scheme: 'autogiro' as const,
    account: { clearing: digits(f.clearing), account: digits(f.account) },
    source: f.source,
    signedAt: new Date(f.signedAt).toISOString(),
    ...(f.documentId.trim() ? { documentId: f.documentId.trim() } : {}),
  };
}

export const MANDATE_CANCEL_REASONS = ['payer-request', 'insufficient-funds-repeated', 'account-closed', 'insurer-other'] as const;
export type MandateCancelReason = (typeof MANDATE_CANCEL_REASONS)[number];

export interface MandateCancelForm {
  reason: MandateCancelReason | '';
  /** Only for insurer-other; empty: the 30th day. */
  effectiveDate: string;
  note: string;
}

/** The insurer's own cancellation needs a note and at least 30 days; the others apply today. */
export function cancelMandateProblems(f: MandateCancelForm, today: string): ('reason' | 'note' | 'date')[] {
  const out: ('reason' | 'note' | 'date')[] = [];
  if (!f.reason) out.push('reason');
  if (f.reason === 'insurer-other') {
    if (!f.note.trim()) out.push('note');
    if (f.effectiveDate && f.effectiveDate < addDays(today, 30)) out.push('date');
  }
  return out;
}

export function cancelMandateBody(f: MandateCancelForm) {
  return {
    reason: f.reason as MandateCancelReason,
    ...(f.reason === 'insurer-other' && f.effectiveDate ? { effectiveDate: f.effectiveDate } : {}),
    ...(f.note.trim() ? { note: f.note.trim() } : {}),
  };
}

function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** The payer number in groups of four, for reading aloud on the phone. */
export const payerNumberText = (n: string) => n.replace(/(\d{4})(?=\d)/g, '$1 ');
