/**
 * Mandates for direct debit (ADR 0042, punkt 2 and 3): the customer's consent
 * that the insurer draws the premium from a bank account. Autogiro in Sweden
 * first; SEPA comes with step 7g. Pure parts; the service is in index.ts.
 */
import { addDays, type ISODate, type Timestamp } from '@petvold/common';

/** How the mandate came: the insurer's channel (e.g. BankID on its website), the customer's internet bank, or on paper. */
export type MandateSource = 'channel' | 'internetbank' | 'paper';
export type MandateStatus = 'pending' | 'active' | 'rejected' | 'cancelled';

/**
 * Why a mandate is cancelled. The payer's request applies at once; so do the
 * insurer's for repeated missing funds or a closed account. Any other reason
 * of the insurer's needs 30 days' notice.
 */
export const CANCELLATION_REASONS = ['payer-request', 'insufficient-funds-repeated', 'account-closed', 'insurer-other'] as const;
export type MandateCancellationReason = (typeof CANCELLATION_REASONS)[number];
export const NOTICE_DAYS = 30;

export interface Mandate {
  id: string;
  partyId: string;
  /** The payer account in billing it pays for; billing switches the account to autogiro (step 7e). */
  payerAccountId: string;
  market: string;
  scheme: 'autogiro';
  /** The payer number at Bankgirot: 16 digits with a check digit, the same for every mandate of a payer account. */
  payerNumber: string;
  /** The customer's bank account. Personal data: masked in the API, erased with the party. */
  account: { clearing: string; account: string };
  source: MandateSource;
  signedAt: Timestamp;
  /** The signed mandate in the archive (ADR 0038), so it can be shown within two working days. */
  documentId?: string;
  /** As stored: pending until Bankgirot approves it (step 7f). */
  status: MandateStatus;
  /** Bankgirot's code when rejected or cancelled by the bank. */
  statusCode?: string;
  cancellation?: { reason: MandateCancellationReason; effectiveDate: ISODate; note?: string; by: string; at: Timestamp };
  createdAt: Timestamp;
  createdBy: string;
  erasedAt?: Timestamp;
}

/** The Luhn check digit (modulus 10) for a string of digits. */
export function luhnDigit(digits: string): number {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let v = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 0) v = v * 2 > 9 ? v * 2 - 9 : v * 2;
    sum += v;
  }
  return (10 - (sum % 10)) % 10;
}

/** The n:th payer number of the installation: 15 digits of the series and a check digit. */
export function payerNumber(n: number): string {
  if (!Number.isSafeInteger(n) || n < 1 || n >= 10 ** 15) throw new RangeError('The payer number series is 1 to 10^15 - 1');
  const body = String(n).padStart(15, '0');
  return `${body}${luhnDigit(body)}`;
}

/** Whether a payer number has the right check digit. */
export const isPayerNumber = (s: string): boolean => /^\d{16}$/.test(s) && luhnDigit(s.slice(0, 15)) === Number(s[15]);

/** The day a cancellation applies from, or why it cannot. The payer's and the exceptions apply today. */
export function cancellationDate(reason: MandateCancellationReason, today: ISODate, wanted?: ISODate): { date: ISODate } | { problem: string } {
  if (reason !== 'insurer-other') return wanted && wanted > today ? { problem: 'A cancellation for this reason applies at once' } : { date: today };
  const earliest = addDays(today, NOTICE_DAYS);
  if (!wanted) return { date: earliest };
  return wanted < earliest ? { problem: `The insurer cancels with ${NOTICE_DAYS} days' notice: from ${earliest} at the earliest` } : { date: wanted };
}

/** The status as of a day: a cancellation counts from its day. */
export function mandateStatusOn(m: Mandate, today: ISODate): MandateStatus {
  if (m.cancellation && m.cancellation.effectiveDate <= today) return 'cancelled';
  return m.status;
}

/** The mandate as the API shows it: the account masked, and the status as of today. */
export function mandateView(m: Mandate, today: ISODate): Mandate {
  const mask = (s: string) => `${'*'.repeat(Math.max(0, s.length - 4))}${s.slice(-4)}`;
  return { ...m, account: m.erasedAt ? { clearing: '', account: '' } : { clearing: m.account.clearing, account: mask(m.account.account) }, status: mandateStatusOn(m, today) };
}
