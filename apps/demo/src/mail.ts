/**
 * The demo's mailbox (docs/teknik/demotjanst.md, the section on the mailbox):
 * it plays the insurer's document system for offers (ADR 0047, O3). For each
 * offer's notice with its PDF it reads the recipient from the offer, makes the
 * customer's link, "sends" the email by keeping it here, and reports the
 * delivery to Petvold. Petvold never stores the link's address; the mailbox
 * does, as a real email would hold it.
 */
import { shortType } from './cloud-event.ts';
import { call, type PetvoldApi } from './petvold.ts';
import type { components } from './api/schema.d.ts';
import type { StoredEvent } from './store.ts';

type S = components['schemas'];

/** The setting that holds the mailbox, newest first. */
export const MAILBOX_SETTING = 'mailbox';
/** At most this many emails are kept. */
const KEPT = 200;

export interface Mail {
  noticeId: string;
  offerId: string;
  at: string;
  outcome: 'sent' | 'failed';
  /** sent: who it went to. */
  to?: { name: string; email: string };
  language?: string;
  validUntil?: string;
  premium?: { amount: number; currency: string };
  paymentInterval?: string;
  /** sent: the customer's link to the offer's PDF, and until when it works. */
  url?: string;
  linkUntil?: string;
  /** failed: why, as reported to Petvold. */
  reason?: string;
}

/** The offers' notices the events tell of that the mailbox has not handled, oldest first. Pure. */
export function waitingOffers(events: StoredEvent[], mailbox: Mail[]): { noticeId: string; offerId: string }[] {
  const done = new Set(mailbox.map((m) => m.noticeId));
  const out: { noticeId: string; offerId: string }[] = [];
  for (const e of events) {
    if (shortType(e.event.type) !== 'notice.created') continue;
    const data = (e.event.data ?? {}) as Record<string, unknown>;
    if (data.noticeType !== 'offer' || typeof data.offerId !== 'string' || done.has(e.event.subject)) continue;
    done.add(e.event.subject);
    out.push({ noticeId: e.event.subject, offerId: data.offerId });
  }
  return out;
}

/** The recipient's name and email address: the offer's, or the party's. */
async function recipientOf(api: PetvoldApi, offer: S['Offer']): Promise<{ name: string; email: string } | null> {
  const r = offer.recipient as { partyId?: string; name?: string; email?: string };
  if (r.email) return { name: r.name ?? '', email: r.email };
  if (!r.partyId) return null;
  const p = await call<S['PartyRecord']>(api, 'GET', `/v1/parties/${encodeURIComponent(r.partyId)}`);
  const name = p.name ?? [p.givenName, p.familyName].filter(Boolean).join(' ');
  return p.email ? { name, email: p.email } : null;
}

/**
 * Sends one offer's notice, or returns null when it must wait: no PDF yet.
 * A notice already sent or failed in Petvold is not sent again.
 */
export async function sendOffer(api: PetvoldApi, noticeId: string, now: Date): Promise<Mail | null> {
  const notice = await call<S['Notice']>(api, 'GET', `/v1/notices/${encodeURIComponent(noticeId)}`);
  if (notice.status !== 'pending' || !notice.offerId) return null;
  if (!notice.document) return null;
  const at = now.toISOString();
  const offer = await call<S['Offer']>(api, 'GET', `/v1/offers/${encodeURIComponent(notice.offerId)}`);
  const fail = async (reason: string): Promise<Mail> => {
    await call(api, 'POST', `/v1/notices/${encodeURIComponent(noticeId)}/deliveries`, { outcome: 'failed', reason }, true);
    return { noticeId, offerId: offer.id, at, outcome: 'failed', reason };
  };
  // An offer that expired or was withdrawn before it was sent is not sent.
  if (offer.status !== 'open') return fail(`The offer is ${offer.status}`);
  const to = await recipientOf(api, offer);
  if (!to) return fail('No email address');
  const doc = await call<S['Document']>(api, 'GET', `/v1/documents/${encodeURIComponent(notice.document.id)}`);
  const until = doc.customerLinksUntil ? Date.parse(doc.customerLinksUntil) : now.getTime() + 7 * 86_400_000;
  const seconds = Math.floor((until - now.getTime()) / 1000);
  if (seconds < 60) return fail('The offer has run out');
  const link = await call<S['DocumentLinkCreated']>(api, 'POST', `/v1/documents/${encodeURIComponent(doc.id)}/links`, { audience: 'customer', seconds }, true);
  await call(api, 'POST', `/v1/notices/${encodeURIComponent(noticeId)}/deliveries`, { outcome: 'sent', channel: 'email', sentAt: at, documentId: doc.id, sha256: doc.sha256 }, true);
  return {
    noticeId,
    offerId: offer.id,
    at,
    outcome: 'sent',
    to,
    language: notice.language,
    validUntil: offer.validUntil,
    premium: { ...offer.premium },
    paymentInterval: offer.paymentInterval,
    url: link.url,
    linkUntil: link.link.expiresAt,
  };
}

/** Newest first, at most KEPT. Pure. */
export function addMails(mailbox: Mail[], mails: Mail[]): Mail[] {
  return [...mails.reverse(), ...mailbox].slice(0, KEPT);
}
