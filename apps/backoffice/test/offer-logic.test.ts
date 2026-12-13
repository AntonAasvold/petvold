import { test } from 'node:test';
import assert from 'node:assert/strict';
import { customerOpenedAt, linkProblems, mayEraseOffer, mayLinkOffer, mayMakeOfferPdf, mayTakeOut, mayWithdrawOffer, offerSearch, recipientLine } from '../src/offer-logic.ts';

const me = (...permissions: string[]) => ({ subject: 's', roles: [], permissions, scope: { markets: '*' as const } });
const seller = me('offers:read', 'offers:write', 'policies:write', 'parties:read');
const officer = me('offers:read', 'parties:erase');
const toEva = { status: 'open' as const, recipient: { name: 'Eva Ek', email: 'eva@example.test', language: 'sv' }, documents: [{}] };

test('an open offer may be taken out, withdrawn and tied to a customer; an ended one only erased', () => {
  assert.deepEqual([mayTakeOut(seller, toEva), mayWithdrawOffer(seller, toEva), mayLinkOffer(seller, toEva), mayEraseOffer(seller, toEva)], [true, true, true, false]);
  assert.equal(mayLinkOffer(me('offers:write'), toEva), false, 'parties:read is needed to name the customer');
  assert.equal(mayLinkOffer(seller, { ...toEva, partyId: 'pty_1' }), false, 'it has a customer already');
  const expired = { ...toEva, status: 'expired' as const };
  assert.deepEqual([mayTakeOut(seller, expired), mayWithdrawOffer(seller, expired), mayEraseOffer(officer, expired)], [false, false, true]);
  assert.equal(mayEraseOffer(officer, { ...toEva, status: 'accepted' }), false, 'erased with its customer');
  assert.equal(mayEraseOffer(officer, { ...expired, erasure: {} }), false, 'erased already');
  assert.equal(mayTakeOut(seller, { ...toEva, erasure: {} }), false);
});

test('the PDF is made again only for an open offer without one', () => {
  assert.equal(mayMakeOfferPdf(seller, toEva), false);
  assert.equal(mayMakeOfferPdf(seller, { ...toEva, documents: [] }), true);
  assert.equal(mayMakeOfferPdf(seller, { ...toEva, status: 'withdrawn', documents: [] }), false);
});

test('the recipient: a person, a customer, or erased', () => {
  assert.deepEqual(recipientLine(toEva.recipient), { kind: 'person', name: 'Eva Ek', email: 'eva@example.test' });
  assert.deepEqual(recipientLine({ partyId: 'pty_1' }), { kind: 'party', partyId: 'pty_1' });
  assert.deepEqual(recipientLine({ language: 'sv', erased: true }), { kind: 'erased' });
});

test('the search is an offer number or an email address', () => {
  assert.deepEqual(offerSearch(' ofr_9k2 '), { kind: 'id', id: 'ofr_9k2' });
  assert.deepEqual(offerSearch('Eva@Example.test'), { kind: 'email', email: 'Eva@Example.test' });
  assert.deepEqual(offerSearch('Eva'), { kind: 'none' });
});

test("the customer opened the offer when a customer's link was first used", () => {
  const links = [
    { audience: 'internal', accesses: ['2026-12-01T08:00:00.000Z'] },
    { audience: 'customer', accesses: ['2026-12-03T09:00:00.000Z', '2026-12-04T09:00:00.000Z'] },
    { audience: 'customer', accesses: ['2026-12-02T10:00:00.000Z'] },
  ];
  assert.equal(customerOpenedAt(links), '2026-12-02T10:00:00.000Z');
  assert.equal(customerOpenedAt([{ audience: 'customer', accesses: [] }]), null);
});

test('tying needs the customer and how they were identified', () => {
  assert.deepEqual(linkProblems({ partyId: '', reason: ' ' }), ['offer.needCustomer', 'settings.needReason']);
  assert.deepEqual(linkProblems({ partyId: 'pty_1', reason: 'Personal number on the phone' }), []);
});
