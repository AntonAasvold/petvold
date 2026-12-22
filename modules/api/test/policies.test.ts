/** Policies through the API (ADR 0029), with the real wiring to products, animals and parties. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ClaimsService } from '@petvold/claims-core';
import { FixedClock, InMemoryClaimsStore, InMemoryPolicyPort, SequentialIds, StaticRulesPort, fixtures } from '@petvold/claims-store-memory';
import { AnimalService, InMemoryAnimalStore } from '@petvold/animals';
import { InMemoryProductStore, ProductService } from '@petvold/catalog';
import { InMemoryPartyStore, PartyService } from '@petvold/parties';
import { InMemoryPolicyStore, PolicyService } from '@petvold/policies';
import { createApp, InMemoryIdempotencyStore, validatorFor, type Principal } from '@petvold/api';
import { animalPort, productPort } from '../src/wiring.ts';
import { CALCULATION_MODELS } from '@petvold/claims-core';
import { DecisioningService, InMemoryRuleSetStore } from '@petvold/decisioning';
import { PRICE_TERMS, TARIFF } from '@petvold/pricing-core/fixtures';
import { factCatalog, priceTermsV2From, tariffV2From, type PriceTermsV2Content, type TariffV2Content } from '@petvold/pricing-core';
import { UNDERWRITING } from '@petvold/underwriting-core/fixtures';
import { POLICY_CHANNEL_ROLES, withPolicyChannel } from './support/policy-channel.ts';

const tokens: Record<string, Principal> = {
  seller: { subject: 'seller@example.test', roles: ['policy-registrar'], markets: ['SE'] },
  sellerDe: { subject: 'seller-de@example.test', roles: ['policy-registrar'], markets: ['DE'] },
  handler: { subject: 'h@example.test', roles: ['handler'], markets: '*' },
  clinic: { subject: 'klinik-001', roles: ['clinic'], markets: ['SE'], clinicId: 'clinic_001' },
  job: { subject: 'renewal-job', roles: ['renewal-job'], markets: '*' },
  underwriter: { subject: 'uw@example.test', roles: ['underwriter'], markets: ['SE'] },
  portal: { subject: 'portal', roles: ['policy-channel'], markets: ['SE'], policyIds: ['pol_x'] },
  catalog: { subject: 'catalog@example.test', roles: ['catalog-manager'], markets: '*' },
};

const content = {
  market: 'SE',
  currency: 'SEK',
  species: ['dog'],
  names: { en: 'Dog insurance' },
  ruleSeries: 'SE-HUND-VV',
  tariffSeries: 'SE-HUND-TARIFF',
  priceTermsSeries: 'SE-HUND-TERMS',
  vetCare: {
    annualLimits: [3_000_000, 6_000_000],
    defaultAnnualLimit: 6_000_000,
    deductibles: [{ code: 'standard', labels: { en: 'Standard' }, terms: { fixed: 200_000, fixedPer: 'period', periodDays: 125, variableBp: 2500 } }],
    defaultDeductible: 'standard',
    waitingPeriodDays: 30,
  },
};

const DOCUMENTS = (['terms', 'pre-contract', 'ipid'] as const).map((type, i) => ({
  type,
  language: 'sv',
  uri: `https://documents.example.test/se-hund-doc/1/${type}-sv.pdf`,
  sha256: String(i + 1).repeat(64),
}));

/** A price field about the policy (ADR 0045), for the tests of the facts a price reads. */
const PRICE_FIELDS = [{ code: 'service-dog', active: true, definition: { appliesTo: 'policy' as const, type: 'boolean' as const } }];

async function setup() {
  const clock = new FixedClock('2026-11-15T10:00:00.000Z');
  /** The payer accounts' payment methods, as billing would answer (ADR 0045). */
  const paymentMethods: Record<string, 'invoice' | 'autogiro'> = {};
  let n = 0;
  const ids = { next: (p: string) => `${p}_${++n}` };
  const decisioning = new DecisioningService({ store: new InMemoryRuleSetStore(), clock, calculationModels: Object.keys(CALCULATION_MODELS), priceFacts: async () => factCatalog(PRICE_FIELDS) });
  await decisioning.createDraft('SE-HUND-TARIFF', { content: TARIFF as never, calculationModel: 'tariff.v1', effectiveFrom: '2026-01-01' }, 'author');
  await decisioning.submit('SE-HUND-TARIFF', 1, 'author');
  await decisioning.publish('SE-HUND-TARIFF', 1, 'publisher');
  await decisioning.createDraft('SE-HUND-TERMS', { content: PRICE_TERMS as never, calculationModel: 'price-terms.v1', effectiveFrom: '2026-01-01' }, 'author');
  await decisioning.submit('SE-HUND-TERMS', 1, 'author');
  await decisioning.publish('SE-HUND-TERMS', 1, 'publisher');
  await decisioning.createDraft('SE-UW', { content: UNDERWRITING as never, calculationModel: 'underwriting.v1', effectiveFrom: '2026-01-01' }, 'author');
  await decisioning.submit('SE-UW', 1, 'author');
  await decisioning.publish('SE-UW', 1, 'publisher');
  const products = new ProductService({ products: new InMemoryProductStore(), clock, speciesActive: async () => true, ruleSeriesInForce: async () => true });
  await products.createDraft('SE-HUND', { version: '1', salesFrom: '2026-11-01', content } as never, 'author');
  await products.submit('SE-HUND', '1', 'author');
  await products.publish('SE-HUND', '1', 'publisher');
  await products.createDraft('SE-HUND-UW', { version: '1', salesFrom: '2026-11-01', content: { ...content, underwritingSeries: 'SE-UW' } } as never, 'author');
  await products.submit('SE-HUND-UW', '1', 'author');
  await products.publish('SE-HUND-UW', '1', 'publisher');
  const life = { sums: [1_000_000, 2_000_000], maxEntryAgeYears: 6, endsAtAgeYears: 10, valueByAge: [{ fromYears: 0, bp: 10_000 }, { fromYears: 6, bp: 7_500 }], waitingPeriodDays: 30 };
  await products.createDraft('SE-HUND-LIV', { version: '1', salesFrom: '2026-11-01', content: { ...content, life } } as never, 'author');
  await products.submit('SE-HUND-LIV', '1', 'author');
  await products.publish('SE-HUND-LIV', '1', 'publisher');
  await products.createDraft('SE-HUND-DOC', { version: '1', salesFrom: '2026-11-01', content: { ...content, documents: DOCUMENTS } } as never, 'author');
  await products.submit('SE-HUND-DOC', '1', 'author');
  await products.publish('SE-HUND-DOC', '1', 'publisher');
  const partyStore = new InMemoryPartyStore();
  await partyStore.register({ id: 'pty_anna', revision: 1, kind: 'person', market: 'SE', givenName: 'Anna', familyName: 'Example', changedBy: 't', changedAt: clock.now() }, []);
  await partyStore.register({ id: 'pty_bo', revision: 1, kind: 'person', market: 'SE', givenName: 'Bo', familyName: 'Example', changedBy: 't', changedAt: clock.now() }, []);
  const parties = new PartyService({ store: partyStore, clock, ids });
  const animalStore = new InMemoryAnimalStore();
  const animals = new AnimalService({ store: animalStore, references: { get: async () => ({ active: true, parent: 'dog' }) }, clock, ids });
  await animalStore.register(
    { id: 'ani_rex', revision: 1, market: 'SE', species: 'dog', sex: 'male', neutered: false, name: 'Rex', birthDate: '2024-03-01', allowLookup: false, changedBy: 't', changedAt: clock.now() },
    [],
    { seq: 1, partyId: 'pty_anna', validFrom: '2024-05-01', recordedBy: 't', recordedAt: clock.now() },
  );
  await animalStore.register(
    { id: 'ani_lo', revision: 1, market: 'SE', species: 'dog', sex: 'female', neutered: false, name: 'Lo', birthDate: '2023-06-01', allowLookup: false, changedBy: 't', changedAt: clock.now() },
    [],
    { seq: 1, partyId: 'pty_bo', validFrom: '2023-08-01', recordedBy: 't', recordedAt: clock.now() },
  );
  // Sam is 6 when a policy from 2026-12-01 starts, and 7 from July 2027 (ADR 0043).
  await animalStore.register(
    { id: 'ani_sam', revision: 1, market: 'SE', species: 'dog', sex: 'male', neutered: false, name: 'Sam', birthDate: '2020-07-01', allowLookup: false, changedBy: 't', changedAt: clock.now() },
    [],
    { seq: 1, partyId: 'pty_anna', validFrom: '2020-09-01', recordedBy: 't', recordedAt: clock.now() },
  );
  const policies = new PolicyService({
    store: new InMemoryPolicyStore(),
    products: productPort(products),
    animals: animalPort(animals),
    parties,
    tariffs: decisioning,
    underwriting: decisioning,
    engineVersion: 'test',
    priceFields: async () => PRICE_FIELDS,
    paymentMethodOf: async (partyId) => paymentMethods[partyId] ?? null,
    clock,
    ids,
  });
  const service = new ClaimsService({ policies: new InMemoryPolicyPort([]), rules: new StaticRulesPort({}, fixtures.RULES_SE_DOG), store: new InMemoryClaimsStore(), clock, ids: new SequentialIds() });
  const app = createApp({ roles: POLICY_CHANNEL_ROLES, service, clock, decisioning, products, animals, parties, policies, idempotency: new InMemoryIdempotencyStore(), auth: { authenticate: async (t) => (t ? (tokens[t] ?? null) : null) } });
  const call = async (method: string, path: string, token: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        'idempotency-key': `key-pol-${String(++n).padStart(4, '0')}`,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, body: (await res.json()) as any };
  };
  /** Delivers the animal register's events to the policy module, as the installation's relay does. */
  const relay = async () => {
    const events = await animalStore.pendingEvents(100);
    for (const e of events) await policies.handleAnimalEvent(e);
    await animalStore.markPublished(events.map((e) => e.id), clock.now());
  };
  return Object.assign(call, { clock, animals, relay, decisioning, paymentMethods });
}

const issueBody = {
  market: 'SE',
  animalId: 'ani_rex',
  policyholderPartyId: 'pty_anna',
  productVersion: 'SE-HUND@1',
  startDate: '2026-12-01',
  vetCare: { annualLimit: 3_000_000 },
  acceptance: { channel: 'web', reference: 'sess-1', acceptedAt: '2026-11-15T09:58:00Z' },
};
/** Rex with the test tariff: 240 000 × 0.9 (2 years) × 1.0 × 1.0 × 0.95 (no address: rural) = 205 200. */
const REX_PREMIUM = 205_200;

test('a policy is issued, found, and seen by the claims engine as of a date', async () => {
  const call = await setup();
  const res = await call('POST', '/v1/policies', 'seller', issueBody);
  assert.equal(res.status, 201);
  assert.ok(validatorFor('PolicyRecord')(structuredClone(res.body)), JSON.stringify(validatorFor('PolicyRecord').errors));
  const p = res.body;
  assert.deepEqual([p.terms[0].endDate, p.terms[0].vetCare.annualLimit, p.terms[0].deductibleOption], ['2027-12-01', 3_000_000, 'standard']);

  assert.deepEqual((await call('GET', '/v1/policies?animalId=ani_rex', 'handler')).body.items.map((x: any) => x.id), [p.id]);
  assert.deepEqual((await call('GET', '/v1/policies?policyholderPartyId=pty_anna', 'seller')).body.items.map((x: any) => x.id), [p.id]);
  const history = (await call('GET', `/v1/policies/${p.id}/history`, 'handler')).body;
  assert.deepEqual(history.transactions[0].steps.map((s: any) => s.step), ['draft', 'priced', 'underwritten', 'issued']);
  assert.equal(history.transactions[0].issue.paymentInterval, 'year', "the product's default (ADR 0040)");
  const month = await call('POST', '/v1/policies', 'seller', { ...issueBody, paymentInterval: 'month' });
  assert.equal(month.status, 422);
  assert.match(JSON.stringify(month.body), /payment intervals year/);
  const week = await call('POST', '/v1/policies', 'seller', { ...issueBody, paymentInterval: 'week' });
  assert.deepEqual([week.status, JSON.stringify(week.body).includes('paymentInterval')], [422, true], 'not in the contract');

  const snap = await call('GET', `/v1/policies/${p.id}/snapshot?date=2027-03-01`, 'handler');
  assert.equal(snap.status, 200);
  assert.ok(validatorFor('PolicySnapshot')(structuredClone(snap.body)));
  assert.deepEqual([snap.body.productVersion, snap.body.animalBirthDate, snap.body.policyYearEnd], ['SE-HUND@1', '2024-03-01', '2027-12-01']);
  assert.equal((await call('GET', `/v1/policies/${p.id}/snapshot?date=2026-11-30`, 'handler')).status, 404);
  assert.equal((await call('GET', `/v1/policies/${p.id}/snapshot?date=2027-03-01&knownAt=2026-11-15T09:00:00Z`, 'handler')).status, 404);
});

test('scope, permissions and refusals', async () => {
  const call = await setup();
  const p = (await call('POST', '/v1/policies', 'seller', issueBody)).body;
  assert.equal((await call('GET', `/v1/policies/${p.id}`, 'sellerDe')).status, 404);
  assert.equal((await call('GET', `/v1/policies/${p.id}`, 'clinic')).status, 403); // no policies:read
  assert.equal((await call('POST', '/v1/policies', 'sellerDe', issueBody)).status, 403);
  assert.equal((await call('POST', '/v1/policies', 'handler', issueBody)).status, 403);
  assert.equal((await call('POST', '/v1/policies', 'seller', issueBody)).status, 409); // insured already
  assert.equal((await call('POST', '/v1/policies', 'seller', { ...issueBody, animalId: 'ani_none' })).status, 422);
  assert.equal((await call('POST', '/v1/policies', 'seller', { ...issueBody, startDate: '2026-11-01' })).status, 422);
  assert.equal((await call('POST', '/v1/policies', 'seller', { ...issueBody, productVersion: 'SE-HUND@9' })).status, 422);
  assert.equal((await call('POST', '/v1/policies', 'seller', { ...issueBody, vetCare: { annualLimit: 1 } })).status, 422);
  assert.equal((await call('GET', '/v1/policies?animalId=ani_rex&createdTo=2026-11-01', 'handler')).status, 422);
  assert.equal((await call('GET', `/v1/policies/${p.id}/snapshot`, 'handler')).status, 422);
  assert.equal((await call('GET', '/v1/policies/pol_none', 'handler')).status, 404);
});

test('a policy is cancelled and the cancellation reversed', async () => {
  const call = await setup();
  const p = (await call('POST', '/v1/policies', 'seller', issueBody)).body;
  // The test product keeps the term (no policy settings): the customer cannot cancel at once.
  assert.equal((await call('POST', `/v1/policies/${p.id}/cancellations`, 'seller', { reason: 'customer-immediate' })).status, 422);
  assert.equal((await call('POST', `/v1/policies/${p.id}/cancellations`, 'seller', { reason: 'later' })).status, 422);
  assert.equal((await call('POST', `/v1/policies/${p.id}/cancellations`, 'handler', { reason: 'withdrawal' })).status, 403);

  const w = await call('POST', `/v1/policies/${p.id}/cancellations`, 'seller', { reason: 'withdrawal' });
  assert.equal(w.status, 201);
  assert.ok(validatorFor('PolicyTransaction')(structuredClone(w.body)), JSON.stringify(validatorFor('PolicyTransaction').errors));
  assert.deepEqual([w.body.cancellation.effectiveDate, w.body.cancellation.refund], ['2026-12-01', { amount: REX_PREMIUM, currency: 'SEK' }]);
  assert.equal((await call('GET', `/v1/policies/${p.id}/snapshot?date=2027-01-01`, 'handler')).body.status, 'cancelled');
  assert.equal((await call('POST', `/v1/policies/${p.id}/cancellations`, 'seller', { reason: 'customer-term-end' })).status, 409);

  assert.equal((await call('POST', `/v1/policies/${p.id}/reinstatements`, 'seller', { cancellationId: 'ptx_none', note: 'x' })).status, 409);
  const back = await call('POST', `/v1/policies/${p.id}/reinstatements`, 'seller', { cancellationId: w.body.id, note: 'Registered by mistake' });
  assert.equal(back.status, 201);
  assert.equal((await call('GET', `/v1/policies/${p.id}/snapshot?date=2027-01-01`, 'handler')).body.status, 'active');
  const history = (await call('GET', `/v1/policies/${p.id}/history`, 'handler')).body;
  assert.deepEqual(history.transactions.map((t: any) => t.type), ['issue', 'cancel', 'reinstate']);
});

test('the renewal run renews with the version on sale, and a policy can be renewed by hand', async () => {
  const call = await setup();
  const p = (await call('POST', '/v1/policies', 'seller', issueBody)).body;
  assert.equal((await call('POST', '/v1/renewal-runs', 'seller', {})).status, 403); // no policies:renew
  call.clock.set('2027-10-20T03:00:00.000Z');
  const dry = await call('POST', '/v1/renewal-runs', 'job', { dryRun: true });
  assert.equal(dry.status, 200);
  assert.ok(validatorFor('RenewalRunResult')(structuredClone(dry.body)));
  assert.deepEqual(dry.body.renewed.map((r: any) => [r.policyId, r.startDate, r.endDate, r.productVersion]), [[p.id, '2027-12-01', '2028-12-01', 'SE-HUND@1']]);
  const run = await call('POST', '/v1/renewal-runs', 'job', {});
  assert.equal(run.body.renewed.length, 1);
  assert.equal((await call('GET', `/v1/policies/${p.id}`, 'handler')).body.terms.length, 2);
  assert.equal((await call('POST', `/v1/policies/${p.id}/renewals`, 'seller', { premium: { amount: 500_000, currency: 'SEK' } })).status, 403); // a manual price
  assert.equal((await call('POST', `/v1/policies/${p.id}/renewals`, 'underwriter', { premium: { amount: 500_000, currency: 'SEK' } })).status, 422); // needs a reason
  const manual = await call('POST', `/v1/policies/${p.id}/renewals`, 'underwriter', { premium: { amount: 500_000, currency: 'SEK' }, priceOverride: { reason: 'Agreed with the customer' } });
  assert.equal(manual.status, 201);
  assert.deepEqual(manual.body.renewal, { termNo: 3, productVersion: 'SE-HUND@1', premium: { amount: 500_000, currency: 'SEK' } });
});

test('a sale in the animal register becomes a transfer proposal, accepted through the API', async () => {
  const call = await setup();
  const p = (await call('POST', '/v1/policies', 'seller', issueBody)).body;
  call.clock.set('2027-06-10T10:00:00.000Z');
  await call.animals.transfer('ani_rex', { partyId: 'pty_bo', from: '2027-06-01', reason: 'Sold' }, 'registrar');
  await call.relay();
  const list = await call('GET', '/v1/policy-proposals?status=pending', 'handler');
  assert.equal(list.status, 200);
  const [pr] = list.body.items;
  assert.ok(validatorFor('PolicyProposal')(structuredClone(pr)));
  assert.deepEqual([pr.kind, pr.policyId, pr.details.toPartyId, pr.deadline], ['transfer', p.id, 'pty_bo', '2027-07-10']);
  assert.equal((await call('GET', '/v1/policy-proposals', 'sellerDe')).body.items.length, 0);
  assert.equal((await call('POST', `/v1/policy-proposals/${pr.id}/acceptances`, 'handler', { channel: 'web' })).status, 403);
  const ok = await call('POST', `/v1/policy-proposals/${pr.id}/acceptances`, 'seller', { channel: 'web', reference: 'sign-1' });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.decision.outcome, 'accepted');
  const now = (await call('GET', `/v1/policies/${p.id}`, 'handler')).body;
  assert.deepEqual(now.versions.map((v: any) => v.policyholderPartyId), ['pty_anna', 'pty_bo']);
  assert.equal((await call('POST', `/v1/policy-proposals/${pr.id}/rejections`, 'seller', { reason: 'x' })).status, 409);
  assert.deepEqual((await call('POST', '/v1/policy-proposal-expiry-runs', 'job')).body, { expired: [] });
  assert.equal((await call('POST', '/v1/policy-proposal-expiry-runs', 'seller')).status, 403);
});

test('the choices are changed from a day during the term', async () => {
  const call = await setup();
  const p = (await call('POST', '/v1/policies', 'seller', issueBody)).body; // 3 000 000 limit, 480 000 a year
  call.clock.set('2027-06-01T10:00:00.000Z');
  const res = await call('POST', `/v1/policies/${p.id}/changes`, 'seller', {
    from: '2027-06-01',
    vetCare: { annualLimit: 6_000_000 },
    reason: 'Higher amount',
  });
  assert.equal(res.status, 201);
  assert.ok(validatorFor('PolicyTransaction')(structuredClone(res.body)), JSON.stringify(validatorFor('PolicyTransaction').errors));
  assert.equal(res.body.change.annualLimit, 6_000_000);
  assert.ok(res.body.change.premiumAdjustment > 0);
  assert.equal((await call('GET', `/v1/policies/${p.id}/snapshot?date=2027-07-01`, 'handler')).body.vetCare.annualLimit, 6_000_000);
  assert.equal((await call('GET', `/v1/policies/${p.id}/snapshot?date=2027-05-01`, 'handler')).body.vetCare.annualLimit, 3_000_000);
  const policy = (await call('GET', `/v1/policies/${p.id}`, 'handler')).body;
  assert.ok(validatorFor('PolicyRecord')(structuredClone(policy)));
  assert.equal((await call('POST', `/v1/policies/${p.id}/changes`, 'seller', { from: '2027-05-01', vetCare: {}, premium: { amount: 1, currency: 'SEK' }, reason: 'x' })).status, 422);
  assert.equal((await call('POST', `/v1/policies/${p.id}/changes`, 'handler', { from: '2027-07-01', vetCare: {}, premium: { amount: 1, currency: 'SEK' }, reason: 'x' })).status, 403);
});

test('a household group is created, a policy joins and leaves', async () => {
  const call = await setup();
  const p = (await call('POST', '/v1/policies', 'seller', issueBody)).body;
  assert.equal((await call('POST', '/v1/policy-groups', 'sellerDe', { market: 'SE', kind: 'household', holderPartyId: 'pty_anna' })).status, 403);
  assert.equal((await call('POST', '/v1/policy-groups', 'seller', { market: 'SE', kind: 'litter', holderPartyId: 'pty_anna' })).status, 422);
  const g = await call('POST', '/v1/policy-groups', 'seller', { market: 'SE', kind: 'household', holderPartyId: 'pty_anna' });
  assert.equal(g.status, 201);
  const joined = await call('POST', `/v1/policy-groups/${g.body.id}/members`, 'seller', { policyId: p.id });
  assert.equal(joined.status, 201);
  assert.ok(validatorFor('PolicyGroup')(structuredClone(joined.body)));
  assert.deepEqual(joined.body.members.map((m: any) => [m.policyId, m.from]), [[p.id, '2026-12-01']]);
  assert.equal((await call('POST', `/v1/policy-groups/${g.body.id}/members`, 'seller', { policyId: p.id })).status, 409);
  assert.deepEqual((await call('GET', `/v1/policy-groups?policyId=${p.id}`, 'handler')).body.items.map((x: any) => x.id), [g.body.id]);
  assert.equal((await call('GET', `/v1/policy-groups/${g.body.id}`, 'sellerDe')).status, 404);
  assert.equal((await call('GET', '/v1/policy-groups', 'handler')).status, 422);
  call.clock.set('2027-01-10T10:00:00.000Z');
  const left = await call('POST', `/v1/policy-groups/${g.body.id}/members/${p.id}/endings`, 'seller', { reason: 'Moved out' });
  assert.deepEqual([left.status, left.body.members[0].to], [201, '2027-01-10']);
});

test('a price indication from the product\'s tariff, with ids or with the facts', async () => {
  const call = await setup();
  const body = { market: 'SE', productVersion: 'SE-HUND@1', startDate: '2026-12-01', animalId: 'ani_rex', policyholderPartyId: 'pty_anna' };
  const res = await call('POST', '/v1/quotes', 'seller', body);
  assert.equal(res.status, 200);
  assert.ok(validatorFor('Quote')(structuredClone(res.body)), JSON.stringify(validatorFor('Quote').errors));
  // Rex: 2 years on 2026-12-01, no breed, no postal code: 300 000 × 0.9 × 1.0 × 1.0 × 0.95 = 256 500.
  assert.deepEqual([res.body.endDate, res.body.price.annualPremium, res.body.price.facts.zone, res.body.price.facts.ageYears], ['2027-12-01', 256_500, 'rural', 2]);
  // A customer portal gives the facts, not ids.
  assert.equal((await call('POST', '/v1/quotes', 'portal', body)).status, 403);
  const facts = await call('POST', '/v1/quotes', 'portal', { market: 'SE', productVersion: 'SE-HUND@1', startDate: '2026-12-01', animal: { species: 'dog', birthDate: '2024-03-01' }, postalCode: '111 22', vetCare: { annualLimit: 3_000_000 } });
  assert.equal(facts.status, 200);
  assert.equal(facts.body.price.facts.zone, 'city');
  assert.equal((await call('POST', '/v1/quotes', 'sellerDe', body)).status, 403);
  assert.equal((await call('POST', '/v1/quotes', 'handler', body)).status, 403); // no policies:quote
  assert.equal((await call('POST', '/v1/quotes', 'seller', { ...body, animalId: undefined })).status, 422);
});

test('a tariff.v2 in force prices as the tariff.v1 it was converted from, with its factors in the breakdown (ADR 0045)', async () => {
  const call = await setup();
  await call.decisioning.createDraft('SE-HUND-TARIFF', { content: tariffV2From(TARIFF) as never, calculationModel: 'tariff.v2', effectiveFrom: '2026-12-01' }, 'author');
  await call.decisioning.submit('SE-HUND-TARIFF', 2, 'author');
  await call.decisioning.publish('SE-HUND-TARIFF', 2, 'publisher');
  const body = { market: 'SE', productVersion: 'SE-HUND@1', startDate: '2026-12-01', animalId: 'ani_rex', policyholderPartyId: 'pty_anna' };
  const res = await call('POST', '/v1/quotes', 'seller', body);
  assert.equal(res.status, 200);
  assert.ok(validatorFor('Quote')(structuredClone(res.body)), JSON.stringify(validatorFor('Quote').errors));
  assert.equal(res.body.price.annualPremium, 256_500, 'as with tariff.v1');
  assert.deepEqual(res.body.price.breakdown.filter((s: any) => s.code === 'factor').map((s: any) => s.factor), ['age', 'breed-group', 'deductible', 'zone']);
  assert.deepEqual(res.body.price.tariff.version, 2);
  assert.equal(res.body.price.facts.used['holder.zone'], 'rural');
  // Issued with it, the policy keeps the price and the facts it read.
  const issued = await call('POST', '/v1/policies', 'seller', issueBody);
  assert.equal(issued.status, 201);
  assert.equal(issued.body.terms[0].premium, REX_PREMIUM);
});

test('an offer to a prospective customer: made, found by email, withdrawn, and expired by the run (ADR 0047)', async () => {
  const call = await setup();
  const body = {
    market: 'SE',
    productVersion: 'SE-HUND@1',
    startDate: '2026-12-01',
    animal: { species: 'dog', birthDate: '2024-03-01', name: 'Rex' },
    postalCode: '111 22',
    recipient: { name: 'Eva Ek', email: 'eva@example.test' },
    requestedVia: 'phone',
  };
  const res = await call('POST', '/v1/offers', 'seller', body);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.ok(validatorFor('Offer')(structuredClone(res.body)), JSON.stringify(validatorFor('Offer').errors));
  assert.deepEqual([res.body.status, res.body.validUntil, res.body.price.facts.zone, res.body.recipient.language], ['open', '2026-12-15', 'city', 'sv']);
  assert.ok(!JSON.stringify(res.body).includes('111 22'));
  const toAnna = (await call('POST', '/v1/offers', 'seller', { ...body, postalCode: undefined, recipient: { partyId: 'pty_anna' } })).body;

  // Who may: the seller in its market; not a role bound to policies, nor one without offers:*.
  assert.equal((await call('POST', '/v1/offers', 'sellerDe', body)).status, 403);
  assert.equal((await call('POST', '/v1/offers', 'portal', body)).status, 403);
  assert.equal((await call('GET', '/v1/offers', 'handler')).status, 403);
  assert.equal((await call('GET', `/v1/offers/${res.body.id}`, 'sellerDe')).status, 404);
  assert.equal((await call('POST', '/v1/offers', 'seller', { ...body, requestedVia: 'flyer' })).status, 422);
  assert.equal((await call('POST', '/v1/offers', 'seller', { ...body, recipient: { name: 'Eva', email: 'x' } })).status, 422);

  assert.deepEqual((await call('GET', '/v1/offers?email=EVA@example.test', 'seller')).body.items.map((o: any) => o.id), [res.body.id]);
  assert.deepEqual((await call('GET', '/v1/offers?partyId=pty_anna', 'underwriter')).body.items.map((o: any) => o.id), [toAnna.id]);
  assert.deepEqual((await call('GET', '/v1/offers', 'sellerDe')).body.items, []);
  assert.equal((await call('GET', '/v1/offers?status=pending', 'seller')).status, 422);

  assert.equal((await call('POST', `/v1/offers/${res.body.id}/withdrawals`, 'seller', {})).status, 422);
  const withdrawn = await call('POST', `/v1/offers/${res.body.id}/withdrawals`, 'seller', { reason: 'Asked by mistake' });
  assert.deepEqual([withdrawn.status, withdrawn.body.status, withdrawn.body.end.reason], [201, 'withdrawn', 'Asked by mistake']);
  assert.equal((await call('POST', `/v1/offers/${res.body.id}/withdrawals`, 'seller', { reason: 'again' })).status, 409);

  assert.deepEqual((await call('POST', '/v1/offer-expiry-runs', 'job')).body.expired, []);
  assert.equal((await call('POST', '/v1/offer-expiry-runs', 'seller')).status, 403);
  call.clock.set('2026-12-16T10:00:00.000Z');
  const run = await call('POST', '/v1/offer-expiry-runs', 'job');
  assert.deepEqual(run.body.expired.map((o: any) => [o.id, o.status]), [[toAnna.id, 'expired']]);
  assert.deepEqual((await call('GET', '/v1/offers?status=open', 'seller')).body.items, []);
});

test('price terms in a quote: the second animal in a group, and a campaign code', async () => {
  const call = await setup();
  const p = (await call('POST', '/v1/policies', 'seller', issueBody)).body;
  const g = (await call('POST', '/v1/policy-groups', 'seller', { market: 'SE', kind: 'household', holderPartyId: 'pty_anna' })).body;
  await call('POST', `/v1/policy-groups/${g.id}/members`, 'seller', { policyId: p.id });
  const body = { market: 'SE', productVersion: 'SE-HUND@1', startDate: '2026-12-01', animal: { species: 'dog', birthDate: '2024-03-01' }, policyholderPartyId: 'pty_anna' };
  const alone = (await call('POST', '/v1/quotes', 'seller', body)).body.price;
  const second = await call('POST', '/v1/quotes', 'seller', { ...body, groupId: g.id });
  assert.equal(second.status, 200);
  assert.ok(validatorFor('Quote')(structuredClone(second.body)), JSON.stringify(validatorFor('Quote').errors));
  // 256 500 less 10 % (any group, from the second animal) = 230 850 -> 230 900.
  assert.deepEqual([alone.annualPremium, second.body.price.basePremium, second.body.price.annualPremium, second.body.price.facts.discountBp], [256_500, 256_500, 230_900, 1_000]);
  const campaign = (await call('POST', '/v1/quotes', 'seller', { ...body, campaignCode: 'PUPPY2026', startDate: '2026-12-01' })).body.price;
  assert.equal(campaign.facts.discountBp, 2_000);
  assert.equal((await call('POST', '/v1/quotes', 'seller', { ...body, campaignCode: 'NOPE' })).status, 422);
  assert.equal((await call('POST', '/v1/quotes', 'portal', { ...body, policyholderPartyId: undefined, groupId: g.id })).status, 403);
  const portal = await call('POST', '/v1/quotes', 'portal', { ...body, policyholderPartyId: undefined, postalCode: '90000', group: { kind: 'household', memberNo: 2 } });
  assert.equal(portal.body.price.facts.discountBp, 1_000);
});

test('price-terms.v2 in force: the group discount and the campaign as rules, with the same price (ADR 0045)', async () => {
  const call = await setup();
  await call.decisioning.createDraft('SE-HUND-TERMS', { content: priceTermsV2From(PRICE_TERMS) as never, calculationModel: 'price-terms.v2', effectiveFrom: '2026-12-01' }, 'author');
  await call.decisioning.submit('SE-HUND-TERMS', 2, 'author');
  await call.decisioning.publish('SE-HUND-TERMS', 2, 'publisher');
  const p = (await call('POST', '/v1/policies', 'seller', issueBody)).body;
  const g = (await call('POST', '/v1/policy-groups', 'seller', { market: 'SE', kind: 'household', holderPartyId: 'pty_anna' })).body;
  await call('POST', `/v1/policy-groups/${g.id}/members`, 'seller', { policyId: p.id });
  const body = { market: 'SE', productVersion: 'SE-HUND@1', startDate: '2026-12-01', animal: { species: 'dog', birthDate: '2024-03-01' }, policyholderPartyId: 'pty_anna' };
  const second = await call('POST', '/v1/quotes', 'seller', { ...body, groupId: g.id });
  assert.equal(second.status, 200);
  assert.ok(validatorFor('Quote')(structuredClone(second.body)), JSON.stringify(validatorFor('Quote').errors));
  assert.deepEqual([second.body.price.annualPremium, second.body.price.facts.discountBp, second.body.price.priceTerms.version], [230_900, 1_000, 2]);
  assert.deepEqual(second.body.price.breakdown.filter((s: any) => s.code === 'discount').map((s: any) => s.rule), ['group-any-2']);
  const campaign = (await call('POST', '/v1/quotes', 'seller', { ...body, campaignCode: 'PUPPY2026' })).body.price;
  assert.equal(campaign.facts.discountBp, 2_000);
  assert.equal(campaign.facts.used['term.transaction'], 'issue');
  assert.equal((await call('POST', '/v1/quotes', 'seller', { ...body, campaignCode: 'NOPE' })).status, 422);
});

test('the facts a price reads are gathered through the ports, and only those read are kept with it (ADR 0045)', async () => {
  const call = await setup();
  const base = tariffV2From(TARIFF);
  const tariff: TariffV2Content = {
    ...base,
    factors: [
      ...base.factors,
      { code: 'neutered', kind: 'map', fact: 'animal.neutered', values: { true: 9_500 }, default: 10_000 },
      { code: 'service-dog', kind: 'map', fact: 'policy.field.service-dog', values: { true: 11_000 }, default: 10_000 },
    ],
  };
  const terms: PriceTermsV2Content = {
    market: 'SE',
    currency: 'SEK',
    maxTotalDiscountBp: 3_000,
    rules: [
      { code: 'more-policies', when: { fact: 'holder.otherActivePolicies', op: 'gte', value: 1 }, effect: { bp: 700 } },
      { code: 'loyal', when: { fact: 'holder.tenureYears', op: 'gte', value: 1 }, effect: { bp: 500 } },
      { code: 'autogiro', when: { fact: 'holder.paymentMethod', op: 'eq', value: 'autogiro' }, effect: { amount: 10_000 } },
    ],
  };
  for (const [series, content, model] of [['SE-HUND-TARIFF', tariff, 'tariff.v2'], ['SE-HUND-TERMS', terms, 'price-terms.v2']] as const) {
    await call.decisioning.createDraft(series, { content: content as never, calculationModel: model, effectiveFrom: '2026-11-01' }, 'author');
    await call.decisioning.submit(series, 2, 'author');
    await call.decisioning.publish(series, 2, 'publisher');
  }
  const body = { market: 'SE', productVersion: 'SE-HUND@1', startDate: '2026-12-01', animalId: 'ani_rex', policyholderPartyId: 'pty_anna' };
  const rules = (price: any) => price.breakdown.filter((s: any) => s.rule).map((s: any) => s.rule);

  // What a channel asks for: the facts the product's tariff and price terms read, and which it may give.
  await call('PUT', '/v1/reference-data/price-field/service-dog', 'catalog', { labels: { en: 'Service dog' }, definition: { appliesTo: 'policy', type: 'boolean' } });
  const asked = await call('GET', '/v1/price-facts?productVersion=SE-HUND@1&startDate=2026-12-01', 'seller');
  assert.equal(asked.status, 200);
  assert.deepEqual(
    asked.body.items.map((f: any) => [f.key, f.givenByChannel]),
    [
      ['animal.species', false],
      ['cover.annualLimit', false],
      ['animal.ageYears', false],
      ['animal.breed', false],
      ['cover.deductible', false],
      ['holder.zone', false],
      ['animal.neutered', true],
      ['policy.field.service-dog', true],
      ['holder.otherActivePolicies', false],
      ['holder.tenureYears', false],
      ['holder.paymentMethod', true],
    ],
  );
  assert.equal(asked.body.items.find((f: any) => f.field).labels.en, 'Service dog');
  assert.equal((await call('GET', '/v1/price-facts?productVersion=SE-HUND@1', 'seller')).status, 422);
  assert.equal((await call('GET', '/v1/price-facts?productVersion=SE-NONE@1&startDate=2026-12-01', 'seller')).status, 404);

  // Rex from the register (not neutered) and Anna from her policies: none yet.
  const first = (await call('POST', '/v1/quotes', 'seller', body)).body.price;
  assert.deepEqual(
    Object.fromEntries(['animal.neutered', 'holder.otherActivePolicies', 'holder.tenureYears', 'holder.paymentMethod'].map((k) => [k, first.facts.used[k]])),
    { 'animal.neutered': false, 'holder.otherActivePolicies': 0, 'holder.tenureYears': 0, 'holder.paymentMethod': null },
  );
  assert.deepEqual(rules(first), []);

  // Issued: the price keeps only the facts read, not the channel the customer accepted in.
  const rex = await call('POST', '/v1/policies', 'seller', issueBody);
  assert.equal(rex.status, 201);
  const kept = (await call('GET', `/v1/policies/${rex.body.id}`, 'handler')).body.terms[0].pricing.input.facts;
  assert.deepEqual(kept, { 'animal.neutered': false, 'holder.otherActivePolicies': 0, 'holder.tenureYears': 0 });

  // Sam for Anna, who now has Rex and pays by autogiro.
  call.paymentMethods.pty_anna = 'autogiro';
  const sam = (await call('POST', '/v1/quotes', 'seller', { ...body, animalId: 'ani_sam' })).body.price;
  assert.deepEqual(rules(sam), ['more-policies', 'autogiro']);
  assert.equal(sam.facts.discountAmount, 10_000);

  // Someone who is not a customer gives the facts; those Petvold has may not be given.
  const prospect = { market: 'SE', productVersion: 'SE-HUND@1', startDate: '2026-12-01', animal: { species: 'dog', birthDate: '2024-03-01' } };
  const given = await call('POST', '/v1/quotes', 'portal', { ...prospect, facts: { 'animal.neutered': true, 'policy.field.service-dog': true, 'holder.paymentMethod': 'autogiro' } });
  assert.equal(given.status, 200);
  assert.deepEqual(given.body.price.breakdown.filter((s: any) => ['neutered', 'service-dog'].includes(s.factor)).map((s: any) => [s.factor, s.value]), [['neutered', 9_500], ['service-dog', 11_000]]);
  assert.deepEqual(rules(given.body.price), ['autogiro']);
  for (const [b, problem] of [
    [{ ...prospect, facts: { 'animal.species': 'cat' } }, /animal.species cannot be given/],
    [{ ...prospect, facts: { 'animal.neutered': 'yes' } }, /takes true or false/],
    [{ ...prospect, facts: { 'holder.sex': 'f' } }, /holder.sex cannot be given/],
    [{ ...body, facts: { 'animal.neutered': true } }, /comes from the animal register/],
    [{ ...body, facts: { 'holder.paymentMethod': 'invoice' } }, /comes from the payer account/],
  ] as const) {
    const res = await call('POST', '/v1/quotes', 'seller', b);
    assert.equal(res.status, 422);
    assert.match(JSON.stringify(res.body), problem);
  }

  // An offer priced on a neutered Sam does not hold for Sam, who is not; facts it did not know (Anna's) do not count.
  const offer = await call('POST', '/v1/offers', 'seller', {
    market: 'SE',
    productVersion: 'SE-HUND@1',
    startDate: '2026-12-01',
    vetCare: { annualLimit: 3_000_000 },
    animal: { species: 'dog', birthDate: '2020-07-01', name: 'Sam' },
    postalCode: '90000',
    facts: { 'animal.neutered': true },
    recipient: { name: 'Anna Example', email: 'anna@example.test' },
    requestedVia: 'phone',
  });
  assert.equal(offer.status, 201, JSON.stringify(offer.body));
  assert.equal(offer.body.price.facts.used['animal.neutered'], true);
  const fromOffer = await call('POST', '/v1/policies', 'seller', { ...issueBody, animalId: 'ani_sam', offerId: offer.body.id });
  assert.equal(fromOffer.status, 201, JSON.stringify(fromOffer.body));
  const taken = (await call('GET', `/v1/policies/${fromOffer.body.id}/history`, 'seller')).body.transactions[0].issue.offer;
  assert.deepEqual(taken, { offerId: offer.body.id, priceHeld: false, differences: ['facts'] });

  // At Rex's renewal Anna has been a customer for a year, and has Sam's policy besides.
  call.clock.set('2027-10-20T03:00:00.000Z');
  await call('POST', '/v1/renewal-runs', 'job', {});
  const renewed = (await call('GET', `/v1/policies/${rex.body.id}`, 'handler')).body.terms[1].pricing;
  assert.equal(renewed.input.transaction, 'renewal');
  assert.deepEqual([renewed.result.facts.used['holder.tenureYears'], renewed.result.facts.used['holder.otherActivePolicies']], [1, 1]);
  assert.deepEqual(rules(renewed.result), ['more-policies', 'loyal', 'autogiro']);
});

test('an application on a product with health questions: accepted with a rider, referred, and the queue (ADR 0031)', async () => {
  const call = await setup();
  const no = (question: string) => ({ question, value: false });
  const body = {
    ...issueBody,
    productVersion: 'SE-HUND-UW@1',
    answers: [{ question: 'previous-illness', value: true, diagnosisCodes: ['ORA-OTIT'] }, no('ongoing-symptoms'), no('lameness')],
  };

  // The questions the channel asks, from the rules in force.
  const q = await call('GET', '/v1/application-questions?productVersion=SE-HUND-UW@1&species=dog', 'seller');
  assert.equal(q.status, 200);
  assert.ok(validatorFor('ApplicationQuestions')(structuredClone(q.body)), JSON.stringify(validatorFor('ApplicationQuestions').errors));
  assert.deepEqual([q.body.rules.series, q.body.questions.map((x: any) => x.id)], ['SE-UW', ['previous-illness', 'ongoing-symptoms', 'lameness']]);
  assert.equal((await call('GET', '/v1/application-questions?productVersion=SE-HUND@1&species=dog', 'seller')).status, 409);
  assert.equal((await call('GET', '/v1/application-questions?productVersion=SE-HUND-UW@1', 'seller')).status, 422);
  assert.equal((await call('GET', '/v1/application-questions?productVersion=SE-NONE@1&species=dog', 'seller')).status, 404);

  // A product with underwriting rules is applied for; one without is issued directly.
  assert.equal((await call('POST', '/v1/policies', 'seller', { ...issueBody, productVersion: 'SE-HUND-UW@1' })).status, 422);
  assert.equal((await call('POST', '/v1/applications', 'seller', { ...body, productVersion: 'SE-HUND@1' })).status, 422);
  assert.equal((await call('POST', '/v1/applications', 'seller', { ...body, answers: undefined })).status, 422);
  assert.equal((await call('POST', '/v1/applications', 'seller', { ...body, acceptance: undefined })).status, 422);
  assert.equal((await call('POST', '/v1/applications', 'sellerDe', body)).status, 403);
  assert.equal((await call('POST', '/v1/applications', 'portal', body)).status, 403);

  const res = await call('POST', '/v1/applications', 'seller', body);
  assert.equal(res.status, 201);
  assert.ok(validatorFor('Application')(structuredClone(res.body)), JSON.stringify(validatorFor('Application').errors));
  assert.deepEqual([res.body.status, res.body.underwriting.result.outcome, res.body.underwriting.result.rules.series], ['accepted', 'accept-with-riders', 'SE-UW']);
  const policy = (await call('GET', `/v1/policies/${res.body.policyId}`, 'handler')).body;
  assert.ok(validatorFor('PolicyRecord')(structuredClone(policy)), JSON.stringify(validatorFor('PolicyRecord').errors));
  assert.deepEqual(policy.terms[0].riders.map((r: any) => [r.diagnosisCodes, r.source, r.applicationId]), [[['ORA-OTIT'], 'underwriting', res.body.id]]);
  const history = (await call('GET', `/v1/policies/${res.body.policyId}/history`, 'handler')).body;
  assert.deepEqual([history.transactions[0].issue.applicationId, history.transactions[0].issue.acceptance.channel], [res.body.id, 'web']);

  // Lo has symptoms no vet has examined: referred, and in the queue.
  const referred = (await call('POST', '/v1/applications', 'seller', { ...body, animalId: 'ani_lo', policyholderPartyId: 'pty_bo', answers: [no('previous-illness'), { question: 'ongoing-symptoms', value: true }, no('lameness')] })).body;
  assert.deepEqual([referred.status, referred.policyId, referred.underwriting.result.reasons], ['referred', undefined, ['ongoing-symptoms']]);
  const queue = await call('GET', '/v1/applications?status=referred', 'underwriter');
  assert.deepEqual(queue.body.items.map((a: any) => a.id), [referred.id]);
  assert.deepEqual((await call('GET', '/v1/applications', 'seller')).body.items.map((a: any) => a.status), ['accepted', 'referred']);
  assert.deepEqual((await call('GET', '/v1/applications?policyholderPartyId=pty_bo', 'seller')).body.items.map((a: any) => a.id), [referred.id]);
  assert.equal((await call('GET', '/v1/applications?status=open', 'seller')).status, 422);
  assert.equal((await call('GET', `/v1/applications/${referred.id}`, 'underwriter')).body.id, referred.id);
  assert.equal((await call('GET', `/v1/applications/${referred.id}`, 'sellerDe')).status, 404);
  assert.deepEqual((await call('GET', '/v1/applications', 'sellerDe')).body.items, []);
  assert.equal((await call('GET', '/v1/applications/app_none', 'seller')).status, 404);

  // A quote with the answers says what an application would lead to.
  const quote = await call('POST', '/v1/quotes', 'seller', { market: 'SE', productVersion: 'SE-HUND-UW@1', startDate: '2026-12-01', animal: { species: 'dog', birthDate: '2015-01-01' }, answers: body.answers });
  assert.equal(quote.status, 200);
  assert.ok(validatorFor('Quote')(structuredClone(quote.body)), JSON.stringify(validatorFor('Quote').errors));
  assert.deepEqual([quote.body.underwriting.outcome, quote.body.underwriting.reasons], ['decline', ['too-old']]);
});

test('the queue: a person decides with policies:underwrite, the channel withdraws, and the expiry run ends the rest (ADR 0031)', async () => {
  const call = await setup();
  const no = (question: string) => ({ question, value: false });
  const referred = (animalId: string, policyholderPartyId: string) =>
    call('POST', '/v1/applications', 'seller', {
      ...issueBody,
      animalId,
      policyholderPartyId,
      productVersion: 'SE-HUND-UW@1',
      answers: [{ question: 'previous-illness', value: true, diagnosisCodes: ['ORA-OTIT'] }, { question: 'ongoing-symptoms', value: true }, no('lameness')],
    });
  const lo = (await referred('ani_lo', 'pty_bo')).body;
  assert.deepEqual([lo.status, lo.deadline], ['referred', '2026-12-15']);

  const accept = { outcome: 'accept', note: 'The vet record shows a cold, now over' };
  assert.equal((await call('POST', `/v1/applications/${lo.id}/decisions`, 'seller', accept)).status, 403); // no policies:underwrite
  assert.equal((await call('POST', `/v1/applications/${lo.id}/decisions`, 'underwriter', { outcome: 'accept' })).status, 422);
  assert.equal((await call('POST', `/v1/applications/${lo.id}/decisions`, 'underwriter', { outcome: 'decline', note: 'x' })).status, 422); // no reason code
  const decided = await call('POST', `/v1/applications/${lo.id}/decisions`, 'underwriter', accept);
  assert.equal(decided.status, 201);
  assert.ok(validatorFor('Application')(structuredClone(decided.body)), JSON.stringify(validatorFor('Application').errors));
  assert.deepEqual([decided.body.status, decided.body.decision.decidedBy, decided.body.decision.riders[0].source], ['accepted', 'uw@example.test', 'underwriting']);
  const policy = (await call('GET', `/v1/policies/${decided.body.policyId}`, 'handler')).body;
  assert.deepEqual([policy.animalId, policy.terms[0].riders[0].diagnosisCodes], ['ani_lo', ['ORA-OTIT']]);
  assert.equal((await call('POST', `/v1/applications/${lo.id}/decisions`, 'underwriter', accept)).status, 409);
  assert.equal((await call('POST', `/v1/applications/${lo.id}/withdrawals`, 'seller', {})).status, 409);

  // Rex: withdrawn by the channel.
  const rex = (await referred('ani_rex', 'pty_anna')).body;
  assert.equal((await call('POST', `/v1/applications/${rex.id}/withdrawals`, 'sellerDe', {})).status, 404);
  const withdrawn = await call('POST', `/v1/applications/${rex.id}/withdrawals`, 'seller', { reason: 'The customer changed their mind' });
  assert.deepEqual([withdrawn.status, withdrawn.body.status], [201, 'withdrawn']);

  // Rex again, never decided: the expiry run ends it after the deadline.
  const again = (await referred('ani_rex', 'pty_anna')).body;
  assert.deepEqual((await call('POST', '/v1/application-expiry-runs', 'job')).body.expired, []);
  call.clock.set('2026-12-16T10:00:00.000Z');
  assert.equal((await call('POST', `/v1/applications/${again.id}/decisions`, 'underwriter', accept)).status, 409);
  assert.equal((await call('POST', '/v1/application-expiry-runs', 'seller')).status, 403);
  const run = await call('POST', '/v1/application-expiry-runs', 'job');
  assert.deepEqual(run.body.expired.map((a: any) => [a.id, a.status]), [[again.id, 'expired']]);
  assert.deepEqual((await call('GET', '/v1/applications?status=expired', 'underwriter')).body.items.map((a: any) => a.id), [again.id]);
  assert.deepEqual((await call('GET', '/v1/applications?status=referred', 'underwriter')).body.items, []);
});

test('the acceptance names the product documents the customer was shown, as the product lists them (ADR 0032)', async () => {
  const call = await setup();
  const product = (await call('GET', '/v1/products/SE-HUND-DOC/versions', 'handler')).body.items[0];
  assert.deepEqual(product.content.documents, DOCUMENTS);
  const shown = DOCUMENTS.filter((d) => d.type !== 'ipid').map(({ type, language, sha256 }) => ({ type, language, sha256 }));
  const body = { ...issueBody, productVersion: 'SE-HUND-DOC@1' };
  const missing = await call('POST', '/v1/policies', 'seller', body);
  assert.deepEqual([missing.status, missing.body.title], [422, 'acceptance.documents must name the terms and pre-contract the customer was shown']);
  const changed = await call('POST', '/v1/policies', 'seller', { ...body, acceptance: { ...body.acceptance, documents: [shown[0], { ...shown[1], sha256: '9'.repeat(64) }] } });
  assert.equal(changed.status, 422);
  assert.match(changed.body.title, /checksum differs/);
  assert.equal((await call('POST', '/v1/policies', 'seller', { ...body, acceptance: { ...body.acceptance, documents: [{ type: 'brochure', language: 'sv', sha256: '1'.repeat(64) }] } })).status, 422);

  const ok = await call('POST', '/v1/policies', 'seller', { ...body, acceptance: { ...body.acceptance, documents: shown } });
  assert.equal(ok.status, 201);
  const history = (await call('GET', `/v1/policies/${ok.body.id}/history`, 'handler')).body;
  assert.deepEqual(history.transactions[0].issue.acceptance.documents, [shown[1], shown[0]]);
});

test('life cover through the API: chosen at issue, in the term and the quote, checked against the contract (ADR 0043)', async () => {
  const call = await setup();
  const body = { ...issueBody, productVersion: 'SE-HUND-LIV@1', life: { sum: 2_000_000 } };
  const res = await call('POST', '/v1/policies', 'seller', body);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.ok(validatorFor('PolicyRecord')(structuredClone(res.body)), JSON.stringify(validatorFor('PolicyRecord').errors));
  const t = res.body.terms[0];
  // Rex is 2: 3 % of 20 000 kr = 600 kr on top of his premium.
  assert.deepEqual([t.life.sum, t.life.coverFrom, t.life.coverTo, t.premium], [2_000_000, '2026-12-01', '2027-12-01', REX_PREMIUM + 60_000]);
  // The claims engine sees the life cover on the policy (ADR 0043).
  const snap = await call('GET', `/v1/policies/${res.body.id}/snapshot?date=2027-03-01`, 'handler');
  assert.ok(validatorFor('PolicySnapshot')(structuredClone(snap.body)), JSON.stringify(validatorFor('PolicySnapshot').errors));
  assert.deepEqual([snap.body.life.sum, snap.body.life.coverTo, snap.body.life.waitingPeriodDays], [2_000_000, '2027-12-01', 30]);
  const quote = await call('POST', '/v1/quotes', 'seller', { market: 'SE', productVersion: 'SE-HUND-LIV@1', startDate: '2026-12-01', animalId: 'ani_rex', vetCare: { annualLimit: 3_000_000 }, life: { sum: 2_000_000 } });
  assert.equal(quote.status, 200, JSON.stringify(quote.body));
  assert.ok(validatorFor('Quote')(structuredClone(quote.body)), JSON.stringify(validatorFor('Quote').errors));
  assert.deepEqual([quote.body.price.termPremium, quote.body.price.facts.life.annual], [REX_PREMIUM + 60_000, 60_000]);
  assert.equal((await call('POST', '/v1/policies', 'seller', { ...body, animalId: 'ani_lo', life: { sum: 1_500_000 } })).status, 422);
  assert.equal((await call('POST', '/v1/policies', 'seller', { ...body, animalId: 'ani_lo', life: {} })).status, 422, 'the contract needs a sum');
  assert.equal((await call('POST', '/v1/policies', 'seller', { ...issueBody, animalId: 'ani_lo', life: { sum: 1_000_000 } })).status, 422, 'SE-HUND has no life cover');
});

test('life cover is lowered, raised, removed and added again during the term (ADR 0043, F4d)', async () => {
  const call = await setup();
  const p = (await call('POST', '/v1/policies', 'seller', { ...issueBody, productVersion: 'SE-HUND-LIV@1', life: { sum: 2_000_000 } })).body;
  const change = async (on: string, sum: number) => {
    call.clock.set(`${on}T10:00:00.000Z`);
    return call('POST', `/v1/policies/${p.id}/changes`, 'seller', { from: on, vetCare: { annualLimit: 3_000_000 }, life: { sum }, reason: 'The customer changed the life cover.' });
  };
  const lifeOn = async (date: string) => (await call('GET', `/v1/policies/${p.id}/snapshot?date=${date}`, 'handler')).body.life;

  const lower = await change('2027-06-01', 1_000_000);
  assert.equal(lower.status, 201, JSON.stringify(lower.body));
  assert.ok(validatorFor('PolicyTransaction')(structuredClone(lower.body)), JSON.stringify(validatorFor('PolicyTransaction').errors));
  assert.deepEqual([lower.body.change.lifeSum, lower.body.change.premiumAdjustment < 0], [1_000_000, true]);
  assert.deepEqual([(await lifeOn('2027-05-15')).sum, (await lifeOn('2027-06-15')).sum], [2_000_000, 1_000_000]);

  // A raise keeps the cover's first day, and an illness within its waiting period gets the sum before.
  assert.equal((await change('2027-07-01', 2_000_000)).status, 201);
  const raised = await lifeOn('2027-07-15');
  assert.ok(validatorFor('PolicySnapshot')(structuredClone((await call('GET', `/v1/policies/${p.id}/snapshot?date=2027-07-15`, 'handler')).body)));
  assert.deepEqual([raised.sum, raised.coverFrom, raised.raises], [2_000_000, '2026-12-01', [{ from: '2027-07-01', previousSum: 1_000_000 }]]);

  const removed = await change('2027-08-01', 0);
  assert.deepEqual([removed.status, removed.body.change.lifeSum], [201, 0]);
  assert.equal(await lifeOn('2027-08-15'), undefined);
  // Added again: a new first day, from which the waiting period counts.
  assert.equal((await change('2027-09-01', 1_000_000)).status, 201);
  assert.deepEqual([(await lifeOn('2027-09-15')).coverFrom, (await lifeOn('2027-09-15')).sum], ['2027-09-01', 1_000_000]);

  const record = (await call('GET', `/v1/policies/${p.id}`, 'handler')).body;
  assert.ok(validatorFor('PolicyRecord')(structuredClone(record)), JSON.stringify(validatorFor('PolicyRecord').errors));
  assert.deepEqual(record.terms[0].changes.map((c: { lifeRemoved?: boolean; life?: { sum: number } }) => c.lifeRemoved ?? c.life?.sum), [1_000_000, 2_000_000, true, 1_000_000]);
  assert.equal((await change('2027-10-01', 1_500_000)).status, 422, 'a sum the product does not offer');
  assert.equal((await change('2027-10-01', 1_000_000)).status, 409, 'the same sum changes nothing');
});

test('life cover cannot be added or raised above the entry age, but can be lowered and removed (ADR 0043, F4d)', async () => {
  const call = await setup();
  const p = (await call('POST', '/v1/policies', 'seller', { ...issueBody, animalId: 'ani_sam', productVersion: 'SE-HUND-LIV@1', life: { sum: 1_000_000 } })).body;
  assert.ok(p.id, JSON.stringify(p));
  call.clock.set('2027-07-15T10:00:00.000Z');
  const change = (sum: number) => call('POST', `/v1/policies/${p.id}/changes`, 'seller', { from: '2027-07-15', vetCare: { annualLimit: 3_000_000 }, life: { sum }, reason: 'Changed' });
  const raise = await change(2_000_000);
  assert.equal(raise.status, 422);
  assert.match(JSON.stringify(raise.body), /up to 6 years; the animal is 7/, JSON.stringify(raise.body));
  assert.equal((await change(0)).status, 201);
  assert.equal((await change(1_000_000)).status, 422, 'not added again at 7');
});

test('a whole litter at once: one policy per pup for the breeder, in a litter group with the discount from the second (ADR 0007, 0027)', async () => {
  const call = await setup();
  const litter = await call.animals.registerLitter(
    { market: 'SE', species: 'dog', birthDate: '2026-09-01', breederPartyId: 'pty_anna', animals: [{ name: 'Ett', sex: 'male' }, { name: 'Tva', sex: 'female' }, { name: 'Tre', sex: 'female' }] },
    'registrar',
  );
  const body = { market: 'SE', productVersion: 'SE-HUND@1', startDate: '2026-12-01', vetCare: { annualLimit: 3_000_000 }, acceptance: issueBody.acceptance };
  const res = await call('POST', `/v1/litters/${litter.id}/policies`, 'seller', body);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.ok(validatorFor('PolicyGroup')(structuredClone(res.body.group)), JSON.stringify(validatorFor('PolicyGroup').errors));
  assert.deepEqual([res.body.group.kind, res.body.group.litterId, res.body.group.holderPartyId, res.body.group.members.length], ['litter', litter.id, 'pty_anna', 3]);
  assert.deepEqual(res.body.policies.map((p: any) => p.animalId), litter.animalIds);
  const premiums = res.body.policies.map((p: any) => p.terms[0].premium);
  assert.ok(premiums[1] < premiums[0] && premiums[2] === premiums[1], `the second and third get the group discount: ${premiums}`);
  // Again: every pup is insured already, and nothing more is made.
  const again = await call('POST', `/v1/litters/${litter.id}/policies`, 'seller', { ...body, acceptance: { ...issueBody.acceptance, reference: 'sess-2' } });
  assert.equal(again.status, 422);
  assert.match(JSON.stringify(again.body), /insured already/);
  assert.equal((await call('GET', `/v1/policies?policyholderPartyId=pty_anna`, 'handler')).body.items.length, 3);
  assert.equal((await call('POST', `/v1/litters/${litter.id}/policies`, 'seller', { ...body, animalIds: ['ani_rex'] })).status, 422, 'not in the litter');
  assert.equal((await call('POST', '/v1/litters/lit_nope/policies', 'seller', body)).status, 404);
});

test('a policy is taken out from an offer at its price, and an offer is tied to an identified customer (ADR 0047, O4)', async () => {
  const call = await setup();
  const offerBody = {
    market: 'SE',
    productVersion: 'SE-HUND@1',
    startDate: '2026-12-01',
    vetCare: { annualLimit: 3_000_000 },
    animal: { species: 'dog', birthDate: '2024-03-01', name: 'Rex' },
    postalCode: '90000',
    recipient: { name: 'Eva Ek', email: 'eva@example.test' },
    requestedVia: 'phone',
  };
  const o1 = (await call('POST', '/v1/offers', 'seller', offerBody)).body;
  const o2 = (await call('POST', '/v1/offers', 'seller', offerBody)).body;

  const p = await call('POST', '/v1/policies', 'seller', { ...issueBody, offerId: o1.id });
  assert.equal(p.status, 201, JSON.stringify(p.body));
  assert.ok(validatorFor('PolicyRecord')(structuredClone(p.body)), JSON.stringify(validatorFor('PolicyRecord').errors));
  assert.deepEqual([p.body.offerId, p.body.terms[0].premium], [o1.id, o1.premium.amount]);
  const history = (await call('GET', `/v1/policies/${p.body.id}/history`, 'seller')).body;
  assert.deepEqual(history.transactions[0].issue.offer, { offerId: o1.id, priceHeld: true });
  const accepted = (await call('GET', `/v1/offers/${o1.id}`, 'seller')).body;
  assert.ok(validatorFor('Offer')(structuredClone(accepted)), JSON.stringify(validatorFor('Offer').errors));
  assert.deepEqual([accepted.status, accepted.partyId, accepted.end.acceptedAs], ['accepted', 'pty_anna', { policyId: p.body.id }]);
  assert.equal((await call('POST', '/v1/policies', 'seller', { ...issueBody, animalId: 'ani_lo', offerId: o1.id })).status, 409);
  assert.equal((await call('POST', '/v1/policies', 'seller', { ...issueBody, offerId: o2.id, premium: { amount: 1, currency: 'SEK' } })).status, 422);

  // Tied to Bo once he is identified: then only Bo may take it out.
  assert.equal((await call('POST', `/v1/offers/${o2.id}/party-links`, 'seller', { partyId: 'pty_bo' })).status, 422);
  const linked = await call('POST', `/v1/offers/${o2.id}/party-links`, 'seller', { partyId: 'pty_bo', reason: 'Identified by personal identity number' });
  assert.equal(linked.status, 201, JSON.stringify(linked.body));
  assert.ok(validatorFor('Offer')(structuredClone(linked.body)), JSON.stringify(validatorFor('Offer').errors));
  assert.deepEqual([linked.body.partyId, linked.body.link.reason], ['pty_bo', 'Identified by personal identity number']);
  assert.equal((await call('POST', `/v1/offers/${o2.id}/party-links`, 'seller', { partyId: 'pty_anna', reason: 'Again' })).status, 409);
  assert.deepEqual((await call('GET', '/v1/offers?partyId=pty_bo', 'seller')).body.items.map((o: any) => o.id), [o2.id]);
  assert.equal((await call('POST', '/v1/policies', 'seller', { ...issueBody, animalId: 'ani_lo', offerId: o2.id })).status, 422);
  assert.equal((await call('POST', `/v1/offers/${o2.id}/party-links`, 'sellerDe', { partyId: 'pty_bo', reason: 'x' })).status, 404);
});

test('without a filter, the policies taken out are listed newest first, by market, market days and scope', async () => {
  const call = await setup();
  const p = (await call('POST', '/v1/policies', 'seller', issueBody)).body;
  const ids = async (q: string, who = 'handler') => (await call('GET', `/v1/policies${q}`, who)).body.items.map((x: any) => x.id);
  const all = await call('GET', '/v1/policies', 'handler');
  assert.equal(all.status, 200);
  assert.ok(validatorFor('PolicyRecord')(structuredClone(all.body.items[0])), JSON.stringify(validatorFor('PolicyRecord').errors));
  assert.deepEqual(all.body.items.map((x: any) => x.id), [p.id]);
  assert.deepEqual(await ids('?createdFrom=2026-11-15&createdTo=2026-11-15'), [p.id]);
  assert.deepEqual(await ids('?createdFrom=2026-11-16'), []);
  assert.deepEqual(await ids('?market=DE'), []);
  assert.deepEqual(await ids('', 'seller'), [p.id]);
  assert.deepEqual(await ids('', 'sellerDe'), [], 'another market');
  assert.equal((await call('GET', '/v1/policies', 'clinic')).status, 403, 'a clinic reads no policies');
  assert.deepEqual(await ids('', 'portal'), [], 'only its own policies');

  assert.equal((await call('GET', '/v1/policies?createdFrom=2026-11-20&createdTo=2026-11-01', 'handler')).status, 422);
  assert.equal((await call('GET', '/v1/policies?animalId=ani_rex&createdFrom=2026-11-01', 'handler')).status, 422);
  assert.equal((await call('GET', '/v1/policies?animalId=ani_rex&policyholderPartyId=pty_anna', 'handler')).status, 422);
});
