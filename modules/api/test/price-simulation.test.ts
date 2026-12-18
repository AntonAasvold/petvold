/**
 * Simulating a tariff or price terms version against stored prices (ADR 0018,
 * 0030): a policy is priced and issued, and drafts are tried against its price.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compose } from '../src/composition.ts';
import { seedInstallation } from '../src/seed.ts';
import { createApp, validatorFor } from '../src/index.ts';
import { firstDayFrom } from '../src/app.ts';
import { demoAuthenticator } from '../src/demo-tokens.ts';

async function setup() {
  const clock = { now: () => '2026-11-15T10:00:00.000Z' };
  const inst = await compose({ databases: {}, engineVersion: 'test', clock });
  await seedInstallation(inst, clock);
  const app = createApp({ ...inst.deps, auth: demoAuthenticator() });
  let key = 0;
  return async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: { authorization: 'Bearer dev-all', ...(method === 'GET' ? {} : { 'content-type': 'application/json', 'idempotency-key': `sim-key-${++key}` }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, body: (await res.json()) as any };
  };
}

test('a draft tariff is tried against the price of an issued policy, and the price terms stay at the stored version', async () => {
  const call = await setup();
  const party = (await call('POST', '/v1/parties', { kind: 'person', market: 'SE', givenName: 'Test', familyName: 'Person', email: 'test.person@example.test', address: { street: 'Test Street 1', postalCode: '41120', city: 'Gothenburg', country: 'SE' }, language: 'sv' })).body;
  const puppy = (await call('POST', '/v1/animals', { market: 'SE', species: 'dog', breed: 'dog-labrador-retriever', sex: 'female', neutered: true, name: 'Pup', birthDate: '2026-09-01', allowLookup: true, owner: { partyId: party.id, from: '2026-10-27' } })).body;
  const products = (await call('GET', '/v1/product-versions?onSale=2026-12-01&market=SE&species=dog')).body.items;
  const documents = products.find((v: any) => v.id === 'SE-HUND-EXTRA@2026.1').content.documents.map(({ type, language, sha256 }: any) => ({ type, language, sha256 }));
  const no = (question: string) => ({ question, value: false });
  const applied = await call('POST', '/v1/applications', {
    market: 'SE',
    animalId: puppy.id,
    policyholderPartyId: party.id,
    productVersion: 'SE-HUND-EXTRA@2026.1',
    startDate: '2026-12-01',
    acceptance: { channel: 'web', reference: 'sess-1', acceptedAt: '2026-11-15T09:58:00Z', documents },
    answers: [no('previous-illness'), no('ongoing-symptoms'), no('ongoing-treatment')],
  });
  assert.equal(applied.status, 201, JSON.stringify(applied.body));
  const policyId = applied.body.policyId;
  const policy = (await call('GET', `/v1/policies/${policyId}`)).body;
  const stored = policy.terms[0].pricing.result;
  assert.equal(stored.tariff.version, 1);

  // A draft of tariff.v1 with the centre zone at 1.3 instead of 1.2.
  const base = '/v1/rule-sets/SE-HUND-EXTRA-TARIFF/versions';
  const v1 = (await call('GET', `${base}/1`)).body;
  const draft = await call('POST', base, { content: { ...v1.content, zoneFactors: { ...v1.content.zoneFactors, centre: 13_000 } }, calculationModel: 'tariff.v1', effectiveFrom: '2027-06-01' });
  assert.equal(draft.status, 201, JSON.stringify(draft.body));
  const window = { from: '2026-12-01T00:00:00Z', to: '2027-01-01T00:00:00Z' };
  const res = await call('POST', `${base}/${draft.body.version}/simulations`, window);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const r = res.body;
  const v = validatorFor('PriceSimulationResult');
  assert.ok(v(structuredClone(r)), JSON.stringify(v.errors));
  assert.deepEqual([r.kind, r.rulesVersion, r.prices, r.changed, r.failed], ['prices', `SE-HUND-EXTRA-TARIFF@${draft.body.version}`, 1, 1, 0]);
  const item = r.items[0];
  assert.deepEqual([item.policyId, item.termNo, item.from, item.stored.version, item.stored.annualPremium, item.manual], [policyId, 1, '2026-12-01', 'SE-HUND-EXTRA-TARIFF@1', stored.annualPremium, false]);
  assert.ok(item.simulated.annualPremium > item.stored.annualPremium, 'a higher factor, a higher price');
  assert.equal(r.totals[0].simulatedAnnual - r.totals[0].storedAnnual, item.annualDelta);

  // The published tariff.v2 reads neutering, which the stored price did not keep: unknown, so the same price.
  const v2 = (await call('POST', `${base}/2/simulations`, window)).body;
  assert.deepEqual([v2.prices, v2.changed, v2.failed], [1, 0, 0]);
  // Price terms: the version tried with the tariff the price had.
  const terms = (await call('POST', '/v1/rule-sets/SE-HUND-EXTRA-TERMS/versions/2/simulations', window)).body;
  assert.deepEqual([terms.kind, terms.prices, terms.changed], ['prices', 1, 0]);

  // A period without the term's start finds nothing; a period the wrong way round is refused.
  assert.equal((await call('POST', `${base}/2/simulations`, { from: '2026-12-02T00:00:00Z', to: '2027-01-01T00:00:00Z' })).body.prices, 0);
  assert.equal((await call('POST', `${base}/2/simulations`, { from: window.to, to: window.from })).status, 422);
  // Underwriting rules cannot be simulated yet.
  assert.equal((await call('POST', '/v1/rule-sets/SE-HUND-EXTRA-UW/versions/1/simulations', window)).status, 422);
});

test('a price counts on the first day that starts in the period', () => {
  assert.equal(firstDayFrom('2026-12-01T00:00:00Z'), '2026-12-01');
  assert.equal(firstDayFrom('2026-12-01T00:00:01Z'), '2026-12-02');
  assert.equal(firstDayFrom('2026-12-01T01:00:00+02:00'), '2026-12-01', 'the time is read in UTC: 30 November 23:00');
});
