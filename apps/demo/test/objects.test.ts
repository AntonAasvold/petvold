/** A policy, a claim and a customer as the events tell them, and their pages with and without Petvold's API. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.ts';
import { claimEvents, noticesOfParty, partyEvents, policiesOfParty, policyEvents, policyStory } from '../src/objects.ts';
import { MemoryStore, type StoredEvent } from '../src/store.ts';
import { T } from '../src/texts-sv.ts';
import type { PetvoldApi } from '../src/petvold.ts';
import { SECRET, event, signed } from './helpers.ts';

const SOURCE: Record<string, string> = { policy: 'policies', claim: 'claims', notice: 'communications', invoice: 'billing', payout: 'payments' };
let n = 0;
/** Each call a minute after the one before. */
function ev(type: string, subject: string, data: Record<string, unknown>): StoredEvent {
  n++;
  const e = event({
    id: `evt_${n}`,
    type: `petvold.${type}.v1`,
    source: `/petvold/${SOURCE[type.split('.')[0]!]}`,
    subject,
    time: new Date(Date.parse('2026-01-01T08:00:00Z') + n * 60_000).toISOString(),
    sequence: String(n).padStart(20, '0'),
    data,
  });
  return { id: e.id, seq: n, event: e, receivedAt: e.time, deliveries: 1, variants: 1 };
}
const SEK = (amount: number) => ({ amount, currency: 'SEK' });

/** A year of one policy: issued, changed, renewed, a claim paid, transferred, cancelled, reinstated and cancelled again. */
function history(): StoredEvent[] {
  return [
    ev('policy.issued', 'pol_1', { policyId: 'pol_1', transactionId: 'ptx_1', animalId: 'ani_1', policyholderPartyId: 'pty_1', productVersion: 'SE-HUND-BAS@2026.1', startDate: '2026-01-01', endDate: '2027-01-01', premium: SEK(300000) }),
    ev('notice.created', 'ntc_1', { noticeId: 'ntc_1', noticeType: 'policy-confirmation', recipientPartyId: 'pty_1', policyId: 'pol_1', dueBy: '2026-01-04' }),
    ev('notice.delivered', 'ntc_1', { noticeId: 'ntc_1', deliveryId: 'dlv_1', late: true }),
    ev('invoice.issued', 'inv_1', { invoiceId: 'inv_1', partyId: 'pty_1', total: 300000, currency: 'SEK', policyIds: ['pol_1'] }),
    ev('policy.changed', 'pol_1', { policyId: 'pol_1', termNo: 1, changeNo: 1, premiumAdjustment: 12000, currency: 'SEK' }),
    ev('claim.registered', 'clm_1', { claimId: 'clm_1', policyId: 'pol_1', claimNo: 'S-1', treatmentFrom: '2026-03-01', treatmentTo: '2026-03-01', diagnosisCode: 'ORA-OTIT', channel: 'customer' }),
    ev('claim.decided', 'clm_1', { claimId: 'clm_1', decisionId: 'dec_1', seq: 1, payout: 450000, currency: 'SEK' }),
    ev('claim.payout_ordered', 'clm_1', { claimId: 'clm_1', payoutOrderId: 'po_1', decisionId: 'dec_1', policyId: 'pol_1', amount: 450000, currency: 'SEK' }),
    ev('payout.paid', 'pyo_1', { payoutId: 'pyo_1', purpose: 'claim', orderId: 'po_1', claimId: 'clm_1', partyId: 'pty_1', amount: 450000, currency: 'SEK' }),
    ev('policy.renewed', 'pol_1', { policyId: 'pol_1', termNo: 2, startDate: '2027-01-01', endDate: '2028-01-01', productVersion: 'SE-HUND-BAS@2027.1', premium: SEK(320000) }),
    ev('policy.transferred', 'pol_1', { policyId: 'pol_1', fromPartyId: 'pty_1', toPartyId: 'pty_2', from: '2027-02-01' }),
    ev('policy.cancelled', 'pol_1', { policyId: 'pol_1', transactionId: 'ptx_8', reason: 'customer', effectiveDate: '2027-06-01', refund: SEK(100000) }),
    ev('policy.reinstated', 'pol_1', { policyId: 'pol_1', transactionId: 'ptx_9', reverses: 'ptx_8' }),
    ev('claim.registered', 'clm_9', { claimId: 'clm_9', policyId: 'pol_9' }),
  ];
}

test('a policy: its terms with changes, its holder after a transfer, its claims, and a reversed cancellation', () => {
  const s = policyStory(history(), 'pol_1');
  assert.equal(s.policyholder, 'pty_2');
  assert.equal(s.animalId, 'ani_1');
  assert.deepEqual(
    s.terms.map((t) => [t.termNo, t.start, t.end, t.premium?.amount, t.changes, t.adjusted, t.productVersion]),
    [
      [1, '2026-01-01', '2027-01-01', 300000, 1, 12000, 'SE-HUND-BAS@2026.1'],
      [2, '2027-01-01', '2028-01-01', 320000, 0, 0, 'SE-HUND-BAS@2027.1'],
    ],
  );
  assert.deepEqual(s.claims, ['clm_1']);
  assert.equal(s.cancelled, undefined, 'the reinstatement reversed it');
  const again = [...history(), ev('policy.cancelled', 'pol_1', { policyId: 'pol_1', transactionId: 'ptx_10', reason: 'need-ceased', effectiveDate: '2027-08-01', refund: SEK(0) })];
  assert.equal(policyStory(again, 'pol_1').cancelled?.reason, 'need-ceased');
});

test('which events belong to a policy, a claim and a customer', () => {
  const h = history();
  const types = (es: StoredEvent[]) => es.map((e) => e.event.type.replace(/^petvold\./, '').replace(/\.v1$/, ''));
  // The policy's own, its invoice and notice, and every event of its claim, also the payout.
  assert.ok(types(policyEvents(h, 'pol_1')).includes('claim.decided'));
  assert.ok(types(policyEvents(h, 'pol_1')).includes('invoice.issued'));
  assert.ok(types(policyEvents(h, 'pol_1')).includes('payout.paid'));
  assert.ok(!policyEvents(h, 'pol_1').some((e) => e.event.subject === 'clm_9'));
  assert.deepEqual(types(claimEvents(h, 'clm_1')), ['claim.registered', 'claim.decided', 'claim.payout_ordered', 'payout.paid']);
  // The first holder keeps the policy in its list, the second gets it by the transfer.
  assert.deepEqual(policiesOfParty(h, 'pty_1'), ['pol_1']);
  assert.deepEqual(policiesOfParty(h, 'pty_2'), ['pol_1']);
  assert.ok(partyEvents(h, 'pty_1').some((e) => e.event.subject === 'ntc_1'));
  assert.deepEqual(noticesOfParty(h, 'pty_1').map((x) => [x.id, x.outcome, x.late]), [['ntc_1', 'sent', true]]);
});

/** Petvold answering from a script; a path it does not know is 404. */
function petvold(answers: Record<string, unknown>): PetvoldApi {
  const fetch = (async (url: string) => {
    const u = new URL(url);
    const key = u.pathname + (u.search.replace(/[?&]limit=100/, '').replace(/^&/, '?') || '');
    return key in answers ? new Response(JSON.stringify(answers[key]), { status: 200 }) : new Response(JSON.stringify({ title: 'Not found' }), { status: 404 });
  }) as unknown as typeof globalThis.fetch;
  return { baseUrl: 'http://petvold.test', token: 'dev-all', fetch };
}

async function app(readApi?: PetvoldApi) {
  const store = new MemoryStore();
  const a = createApp({ store, secret: () => SECRET, status: () => ({ state: 'ready' }), now: () => new Date('2027-07-01T10:00:10Z'), basePath: '/demo', backofficeUrl: 'https://bo.example', css: '', ...(readApi ? { readApi } : {}) });
  for (const e of history()) {
    const at = Math.floor(Date.parse('2027-07-01T10:00:05Z') / 1000);
    assert.equal((await a.request('/webhooks/petvold', signed(JSON.stringify(e.event), { id: e.id, at }))).status, 204);
  }
  return a;
}

test('the policy page shows the events, the checks and what the API says', async () => {
  const api = petvold({
    '/v1/policies/pol_1': { id: 'pol_1', inceptionDate: '2026-01-01', terms: [], versions: [] },
    '/v1/animals/ani_1': { id: 'ani_1', name: 'Bamse' },
    '/v1/parties/pty_2': { id: 'pty_2', kind: 'person', givenName: 'Eva', familyName: 'Exempel' },
    '/v1/premium-plans?policyId=pol_1': {
      items: [
        { id: 'ppl_1', policyId: 'pol_1', termNo: 1, plan: { termStart: '2026-01-01', termEnd: '2027-01-01', interval: 'month', termPremium: 300000, installments: [{ seq: 1, premium: 150000, amount: 150000 }, { seq: 2, premium: 150000, amount: 150000 }], total: 300000, currency: 'SEK' } },
        { id: 'ppl_2', policyId: 'pol_1', termNo: 2, plan: { termStart: '2027-01-01', termEnd: '2028-01-01', interval: 'year', termPremium: 320000, installments: [{ seq: 1, premium: 320000, amount: 320000 }], total: 320000, currency: 'SEK' } },
      ],
    },
    '/v1/invoices?policyId=pol_1': { items: [{ id: 'inv_1', number: 'SE-2026-000001', dueDate: '2026-01-31', total: 300000, paid: 300000, credited: 0, open: 0, status: 'paid', currency: 'SEK' }] },
    '/v1/claims?policyId=pol_1': { items: [{ id: 'clm_1', claimNo: 'S-1', status: 'decided', currency: 'SEK', latestDecision: { payout: 450000 } }] },
  });
  const page = await (await (await app(api)).request('/policies/pol_1')).text();
  for (const s of ['Bamse', 'Eva Exempel', 'SE-2026-000001', T.invoiceStatus.paid!, T.claimStatus.decided!, T.interval.month!, T.policyActive, T.checksHold, '/demo/claims/clm_1', 'https://bo.example/policies/pol_1']) {
    assert.ok(page.includes(s), s);
  }
});

test('without an answer from Petvold the page still shows the events, and says why the rest is missing', async () => {
  const down = { baseUrl: 'http://petvold.test', token: 'dev-all', fetch: (async () => Promise.reject(new Error('connect ECONNREFUSED'))) as unknown as typeof fetch };
  const a = await app(down);
  const claim = await (await a.request('/claims/clm_1')).text();
  assert.ok(claim.includes(T.steps['payout.paid']!));
  assert.ok(claim.includes(T.apiFailed('connect ECONNREFUSED')));
  const party = await (await a.request('/parties/pty_1')).text();
  assert.ok(party.includes('/demo/policies/pol_1'));
  assert.ok(party.includes(T.noticeOutcome.sent!));
  // A token that may not read the object.
  const none = await (await (await app(petvold({}))).request('/parties/pty_1')).text();
  assert.ok(none.includes(T.apiNotFound));
  // Without a token for reading, only the events.
  const plain = await (await (await app()).request('/policies/pol_1')).text();
  assert.ok(plain.includes(T.timelineTitle) && !plain.includes(T.apiNotFound));
});

test('the list links a policy, a claim and a customer to their pages', async () => {
  const list = await (await (await app()).request('/events')).text();
  assert.ok(list.includes('href="/demo/policies/pol_1"'));
  assert.ok(list.includes('href="/demo/claims/clm_1"'));
});
