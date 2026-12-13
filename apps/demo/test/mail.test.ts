import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addMails, sendOffer, waitingOffers, type Mail } from '../src/mail.ts';
import type { StoredEvent } from '../src/store.ts';
import { event } from './helpers.ts';

const stored = (seq: number, type: string, subject: string, data: Record<string, unknown>): StoredEvent => ({
  id: `evt_${seq}`,
  seq,
  event: event({ id: `evt_${seq}`, type: `petvold.${type}.v1`, subject, data }),
  receivedAt: '2026-12-13T10:00:00.000Z',
  deliveries: 1,
  variants: 1,
});

test('the mailbox waits for the offers whose notices it has not handled, and only those', () => {
  const events = [
    stored(1, 'notice.created', 'ntc_1', { noticeType: 'offer', offerId: 'ofr_1' }),
    stored(2, 'notice.created', 'ntc_2', { noticeType: 'invoice', invoiceId: 'inv_1' }),
    stored(3, 'notice.created', 'ntc_3', { noticeType: 'offer', offerId: 'ofr_3' }),
    stored(4, 'notice.document_made', 'ntc_3', { noticeType: 'offer' }),
  ];
  const sent: Mail = { noticeId: 'ntc_1', offerId: 'ofr_1', at: '2026-12-13T10:00:00.000Z', outcome: 'sent' };
  assert.deepEqual(waitingOffers(events, [sent]), [{ noticeId: 'ntc_3', offerId: 'ofr_3' }]);
  assert.deepEqual(addMails([sent], [{ ...sent, noticeId: 'ntc_3' }]).map((m) => m.noticeId), ['ntc_3', 'ntc_1']);
});

/** Petvold's API as the document system sees it, with the calls made. */
function petvold(o: { document?: boolean; status?: string; recipient?: Record<string, unknown> } = {}) {
  const calls: { method: string; path: string; body?: any }[] = [];
  const answers: Record<string, unknown> = {
    'GET /v1/notices/ntc_1': { id: 'ntc_1', type: 'offer', offerId: 'ofr_1', language: 'sv', status: 'pending', ...(o.document === false ? {} : { document: { id: 'doc_1', sha256: 'a'.repeat(64) } }) },
    'GET /v1/offers/ofr_1': {
      id: 'ofr_1',
      status: o.status ?? 'open',
      validUntil: '2026-12-20',
      premium: { amount: 41_000, currency: 'SEK' },
      paymentInterval: 'month',
      recipient: o.recipient ?? { name: 'Eva Ek', email: 'eva@example.test', language: 'sv' },
    },
    'GET /v1/parties/pty_1': { id: 'pty_1', givenName: 'Bo', familyName: 'Ek', email: 'bo@example.test' },
    'GET /v1/documents/doc_1': { id: 'doc_1', sha256: 'a'.repeat(64), customerLinksUntil: '2026-12-20T23:00:00.000Z' },
    'POST /v1/documents/doc_1/links': { url: 'https://petvold.example.test/d/lnk_1.sig', link: { expiresAt: '2026-12-20T23:00:00.000Z' } },
    'POST /v1/notices/ntc_1/deliveries': { id: 'ntc_1' },
  };
  const fetch = (async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    const key = `${init.method} ${path}`;
    calls.push({ method: init.method!, path, ...(init.body ? { body: JSON.parse(String(init.body)) } : {}) });
    const body = answers[key];
    return new Response(JSON.stringify(body ?? { title: 'Not found' }), { status: body ? 200 : 404, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof globalThis.fetch;
  return { api: { baseUrl: 'http://petvold.test', token: 'dev-documents', fetch }, calls };
}

const now = new Date('2026-12-13T10:00:00.000Z');

test("an offer is sent with the customer's link, which lasts until the end of the offer's last day, and the delivery is reported", async () => {
  const p = petvold();
  const m = (await sendOffer(p.api, 'ntc_1', now))!;
  assert.deepEqual([m.outcome, m.to, m.url, m.validUntil, m.language], ['sent', { name: 'Eva Ek', email: 'eva@example.test' }, 'https://petvold.example.test/d/lnk_1.sig', '2026-12-20', 'sv']);
  const link = p.calls.find((c) => c.path === '/v1/documents/doc_1/links')!;
  assert.deepEqual(link.body, { audience: 'customer', seconds: (Date.parse('2026-12-20T23:00:00.000Z') - now.getTime()) / 1000 });
  const delivery = p.calls.find((c) => c.path === '/v1/notices/ntc_1/deliveries')!;
  assert.deepEqual(delivery.body, { outcome: 'sent', channel: 'email', sentAt: now.toISOString(), documentId: 'doc_1', sha256: 'a'.repeat(64) });
});

test("an offer to a party goes to the party's email address", async () => {
  const p = petvold({ recipient: { partyId: 'pty_1' } });
  assert.deepEqual((await sendOffer(p.api, 'ntc_1', now))!.to, { name: 'Bo Ek', email: 'bo@example.test' });
});

test('without its PDF the offer waits, and an offer no longer open is reported as not sent', async () => {
  const waiting = petvold({ document: false });
  assert.equal(await sendOffer(waiting.api, 'ntc_1', now), null);
  assert.equal(waiting.calls.some((c) => c.method === 'POST'), false);

  const withdrawn = petvold({ status: 'withdrawn' });
  const m = (await sendOffer(withdrawn.api, 'ntc_1', now))!;
  assert.deepEqual([m.outcome, m.reason], ['failed', 'The offer is withdrawn']);
  assert.deepEqual(withdrawn.calls.filter((c) => c.method === 'POST').map((c) => [c.path, c.body.outcome]), [['/v1/notices/ntc_1/deliveries', 'failed']]);
});
