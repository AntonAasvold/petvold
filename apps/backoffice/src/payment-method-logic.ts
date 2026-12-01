/**
 * How a payer account pays, in the back office (ADR 0042): invoice or
 * Autogiro. Pure, so it is tested without a browser; the API decides.
 */

export type PaymentMethod = 'invoice' | 'autogiro';

/**
 * Which method the account can switch to, or why not: autogiro needs an
 * active mandate for the account, and is only in SE with SEK. Invoice can
 * always be chosen.
 */
export function switchTo(account: { paymentMethod: PaymentMethod; market: string; currency: string }, mandates: { status: string }[]): { to: PaymentMethod } | { blocked: 'market' | 'no-mandate' } {
  if (account.paymentMethod === 'autogiro') return { to: 'invoice' };
  if (account.market !== 'SE' || account.currency !== 'SEK') return { blocked: 'market' };
  return mandates.some((m) => m.status === 'active') ? { to: 'autogiro' } : { blocked: 'no-mandate' };
}

export function switchBody(to: PaymentMethod, reason: string): { paymentMethod: PaymentMethod; reason: string } | null {
  const r = reason.trim();
  return r ? { paymentMethod: to, reason: r } : null;
}
