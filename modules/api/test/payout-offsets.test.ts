/**
 * Unpaid premium offset against a claim's payout (ADR 0040, punkt 8, UTB-10):
 * the customer's explanation of the decision says what was taken off and why.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CALCULATION_MODELS, ClaimsService } from '@petvold/claims-core';
import { FixedClock, InMemoryClaimsStore, InMemoryPolicyPort, SequentialIds, fixtures } from '@petvold/claims-store-memory';
import { DecisioningRulesPort, DecisioningService, InMemoryRuleSetStore } from '@petvold/decisioning';
import { BillingService, InMemoryBillingStore } from '@petvold/billing';
import { createApp, InMemoryIdempotencyStore, validatorFor, type Principal } from '@petvold/api';

const tokens: Record<string, Principal> = {
  author: { subject: 'author@example.test', roles: ['rules-author'], markets: ['SE'] },
  publisher: { subject: 'publisher@example.test', roles: ['rules-publisher'], markets: ['SE'] },
  clinic: { subject: 'klinik-001', roles: ['clinic'], markets: ['SE'], clinicId: 'clinic_001' },
  handler: { subject: 'h@example.test', roles: ['handler'], markets: ['SE'] },
};

test("the explanation of a decision shows the unpaid premium offset against its payout, in the customer's language", async () => {
  const clock = new FixedClock('2026-11-13T14:00:00.000Z');
  const decisioning = new DecisioningService({ store: new InMemoryRuleSetStore(), clock, calculationModels: Object.keys(CALCULATION_MODELS) });
  const service = new ClaimsService({
    policies: new InMemoryPolicyPort([{ snapshot: fixtures.bellaPolicy(), sysFrom: '2026-03-03T00:00:00Z' }]),
    rules: new DecisioningRulesPort(decisioning, () => 'SE-HUND-VV'),
    store: new InMemoryClaimsStore(),
    clock,
    ids: new SequentialIds(),
  });
  const billingStore = new InMemoryBillingStore();
  const billing = new BillingService({
    store: billingStore,
    products: { billing: async () => null },
    policies: { policyholderOn: async () => null },
    clock,
    ids: { next: (p) => `${p}_1` },
  });
  const app = createApp({ service, decisioning, billing, clock, idempotency: new InMemoryIdempotencyStore(), auth: { authenticate: async (t) => (t ? (tokens[t] ?? null) : null) } });
  let n = 0;
  const call = async (method: string, path: string, token: string, body?: unknown, language = 'sv') => {
    const res = await app.request(path, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        'accept-language': language,
        'idempotency-key': `key-ofs-${String(++n).padStart(4, '0')}`,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, body: (await res.json()) as any };
  };
  const { rulesVersion: _v, ...content } = fixtures.RULES_SE_DOG;
  const base = '/v1/rule-sets/SE-HUND-VV/versions';
  await call('POST', base, 'author', { content, calculationModel: 'vet-care.v1', effectiveFrom: '2026-01-01' });
  await call('POST', `${base}/1/submissions`, 'author', {});
  await call('POST', `${base}/1/publications`, 'publisher', {});
  const { receivedAt: _r, ...claim } = fixtures.otitisClaim();
  const made = await call('POST', '/v1/claims', 'clinic', claim);
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const claimId = made.body.claim.id;
  const before = await call("GET", `/v1/claims/${claimId}/decisions/1/explanation`, "handler");
  assert.equal(before.status, 200, JSON.stringify(before.body));
  assert.equal(before.body.offsets, undefined, 'nothing offset');

  // Billing offset 400 kr of unpaid premium against the payout (as payments asks it to before paying).
  const d = before.body;
  await billingStore.addPayoutOffset('po_1', 'bac_1', () => ({
    offset: {
      id: 'pof_1',
      orderId: 'po_1',
      claimId: d.claimId,
      decisionId: d.decisionId,
      policyId: 'pol_1',
      partyId: 'pty_anna',
      accountId: 'bac_1',
      market: 'SE',
      currency: 'SEK',
      payoutAmount: d.payout,
      amount: 40_000,
      invoices: [{ invoiceId: 'inv_1', invoiceNo: 'SE-2026-000007', amount: 40_000 }],
      onDate: '2026-11-13',
      at: clock.now(),
    },
    events: [],
  }));
  const sv = await call('GET', `/v1/claims/${d.claimId}/decisions/1/explanation`, 'handler');
  assert.ok(validatorFor('DecisionExplanation')(structuredClone(sv.body)), JSON.stringify(validatorFor('DecisionExplanation').errors));
  const [o] = sv.body.offsets;
  assert.deepEqual([o.offsetId, o.amount, o.payoutAmount, o.invoices], ['pof_1', 40_000, d.payout, [{ invoiceNo: 'SE-2026-000007', amount: 40_000 }]]);
  // The Swedish text, from the language catalog: the invoice and the amount in Swedish money format.
  assert.ok(o.message.includes('SE-2026-000007') && /400,00\skr/.test(o.message), o.message);
  const en = await call('GET', `/v1/claims/${d.claimId}/decisions/1/explanation`, 'handler', undefined, 'en');
  assert.match(en.body.offsets[0].message, /^Unpaid premium on invoice SE-2026-000007 was taken off the payout: SEK\s?400\.00 of /);
  assert.notEqual(en.body.offsets[0].message, o.message, 'in the language asked for');
});
