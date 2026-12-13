/**
 * Offers in the back office (ADR 0047): who may do what with an offer, how the
 * list is searched, and when the customer opened it. Pure; tested with node:test.
 */
import { can, type Me } from './permissions.ts';

export interface OfferLike {
  status: 'open' | 'accepted' | 'expired' | 'withdrawn';
  recipient: { partyId: string } | { name: string; email: string; language?: string } | { language: string; erased: boolean };
  partyId?: string;
  erasure?: unknown;
  documents?: unknown[];
}

const isOpen = (o: OfferLike) => o.status === 'open' && !o.erasure;

/** Teckna: New policy with ?offer=, which needs the right to issue and to read the offer. */
export const mayTakeOut = (me: Me | null, o: OfferLike): boolean => isOpen(o) && can(me, 'policies:write') && can(me, 'offers:read');

export const mayWithdrawOffer = (me: Me | null, o: OfferLike): boolean => isOpen(o) && can(me, 'offers:write');

/** Only an open offer to someone who is not a customer yet, by someone who may also look up customers. */
export const mayLinkOffer = (me: Me | null, o: OfferLike): boolean => isOpen(o) && !o.partyId && can(me, 'offers:write') && can(me, 'parties:read');

/** An accepted offer goes with its customer, so only one that was not accepted. */
export const mayEraseOffer = (me: Me | null, o: OfferLike): boolean => !o.erasure && o.status !== 'accepted' && can(me, 'parties:erase');

/** The PDF made again, when the offer has none. */
export const mayMakeOfferPdf = (me: Me | null, o: OfferLike): boolean => isOpen(o) && (o.documents?.length ?? 0) === 0 && can(me, 'offers:write');

/** The recipient as one line: the name and address, "erased", or null for a customer (shown with a link). */
export function recipientLine(r: OfferLike['recipient']): { kind: 'person'; name: string; email: string } | { kind: 'erased' } | { kind: 'party'; partyId: string } {
  if ('partyId' in r) return { kind: 'party', partyId: r.partyId };
  if ('email' in r) return { kind: 'person', name: r.name, email: r.email };
  return { kind: 'erased' };
}

/** What a search on the Offers page means: an offer number, an email address, or nothing to search for. */
export function offerSearch(text: string): { kind: 'id'; id: string } | { kind: 'email'; email: string } | { kind: 'none' } {
  const v = text.trim();
  if (/^ofr_[A-Za-z0-9]+$/.test(v)) return { kind: 'id', id: v };
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return { kind: 'email', email: v };
  return { kind: 'none' };
}

/** When the customer first opened the PDF, through a link the document system made; null if never. */
export function customerOpenedAt(links: { audience: string; accesses: string[] }[]): string | null {
  const times = links.filter((l) => l.audience === 'customer').flatMap((l) => l.accesses).sort();
  return times[0] ?? null;
}

/** What tying an offer to a customer needs, as message ids. */
export function linkProblems(f: { partyId: string; reason: string }): string[] {
  const out: string[] = [];
  if (!f.partyId) out.push('offer.needCustomer');
  if (!f.reason.trim()) out.push('settings.needReason');
  return out;
}
