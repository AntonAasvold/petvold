/** Price fields and the fact catalog through the API (ADR 0045, P1). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ClaimsService } from '@petvold/claims-core';
import { FixedClock, InMemoryClaimsStore, InMemoryPolicyPort, SequentialIds, StaticRulesPort, fixtures } from '@petvold/claims-store-memory';
import { createApp, InMemoryIdempotencyStore, validatorFor, type Principal } from '@petvold/api';
import { InMemoryPartyStore, PartyService } from '@petvold/parties';

const tokens: Record<string, Principal> = {
  registrar: { subject: 'registrar@example.test', roles: ['animal-registrar'], markets: ['SE'] },
  catalog: { subject: 'catalog@example.test', roles: ['catalog-manager'] },
  clinic: { subject: 'klinik-001', roles: ['clinic'], markets: ['SE'], clinicId: 'clinic_001' },
};

async function setup() {
  const clock = new FixedClock('2026-11-15T10:00:00.000Z');
  const service = new ClaimsService({
    policies: new InMemoryPolicyPort([]),
    rules: new StaticRulesPort({}, fixtures.RULES_SE_DOG),
    store: new InMemoryClaimsStore(),
    clock,
    ids: new SequentialIds(),
  });
  const partyStore = new InMemoryPartyStore();
  await partyStore.register({ id: 'pty_anna', revision: 1, kind: 'person', market: 'SE', givenName: 'Anna', familyName: 'Example', changedBy: 'test', changedAt: clock.now() }, []);
  const app = createApp({
    service,
    clock,
    parties: new PartyService({ store: partyStore, clock, ids: { next: (p) => `${p}_x` } }),
    idempotency: new InMemoryIdempotencyStore(),
    auth: { authenticate: async (t) => (t ? (tokens[t] ?? null) : null) },
  });
  let n = 0;
  return (method: string, path: string, token: string, body?: unknown, lang?: string) =>
    app.request(path, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        'idempotency-key': `key-pf-${String(++n).padStart(4, '0')}`,
        ...(lang ? { 'accept-language': lang } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
}

const fact = validatorFor('PriceFact');
const item = validatorFor('ReferenceItem');
const record = validatorFor('AnimalRecord');
const valid = (v: typeof fact, x: unknown) => assert.ok(v(structuredClone(x)), JSON.stringify(v.errors));

const horseUse = {
  labels: { en: 'Use', de: 'Nutzung' },
  definition: {
    appliesTo: 'animal',
    type: 'code',
    species: ['horse'],
    codes: [
      { code: 'family', labels: { en: 'Family', de: 'Familie' }, active: true },
      { code: 'competition', labels: { en: 'Competition', de: 'Wettkampf' }, active: true },
    ],
  },
};

test('a price field is defined in the reference data and joins the fact catalog', async () => {
  const call = await setup();
  await call('PUT', '/v1/reference-data/species/horse', 'catalog', { labels: { en: 'Horse' } });
  const put = await call('PUT', '/v1/reference-data/price-field/horse-use', 'catalog', horseUse);
  assert.equal(put.status, 201);
  valid(item, await put.json());
  await call('PUT', '/v1/reference-data/price-field/service-dog', 'catalog', { labels: { en: 'Service dog' }, definition: { appliesTo: 'policy', type: 'boolean' } });

  const res = await call('GET', '/v1/price-facts?limit=100', 'clinic', undefined, 'de');
  assert.equal(res.status, 200);
  const { items } = (await res.json()) as { items: any[] };
  items.forEach((x) => valid(fact, x));
  const keys = items.map((x) => x.key);
  assert.deepEqual(keys.slice(0, 4), ['animal.species', 'animal.breed', 'animal.sex', 'animal.neutered']);
  assert.deepEqual(keys.slice(-2), ['animal.field.horse-use', 'policy.field.service-dog']);
  // Nothing about the policyholder as a person.
  assert.ok(!keys.some((k) => /holder\.(sex|age|birth|citizenship|language)/.test(k)));
  const use = items.find((x) => x.key === 'animal.field.horse-use');
  assert.deepEqual([use.type, use.label, use.field, use.species], ['code', 'Nutzung', true, ['horse']]);
  assert.deepEqual(use.values.map((v: any) => [v.code, v.label]), [['family', 'Familie'], ['competition', 'Wettkampf']]);
});

test('a price field cannot change what it is, and its values are checked on the animal', async () => {
  const call = await setup();
  for (const [kind, code] of [['species', 'horse'], ['species', 'dog'], ['sex', 'female']]) {
    await call('PUT', `/v1/reference-data/${kind}/${code}`, 'catalog', { labels: { en: code } });
  }
  await call('PUT', '/v1/reference-data/price-field/horse-use', 'catalog', horseUse);
  const moved = await call('PUT', '/v1/reference-data/price-field/horse-use', 'catalog', { ...horseUse, definition: { ...horseUse.definition, type: 'integer', codes: undefined }, basedOnRevision: 1, reason: 'x' });
  assert.equal(moved.status, 422);
  assert.equal((await call('PUT', '/v1/reference-data/species/cat', 'catalog', { labels: { en: 'Cat' }, definition: horseUse.definition })).status, 422);

  const mare = { market: 'SE', species: 'horse', sex: 'female', name: 'Stella', birthDate: '2018-05-01', owner: { partyId: 'pty_anna', from: '2018-06-01' } };
  const bad = await call('POST', '/v1/animals', 'registrar', { ...mare, fields: { 'horse-use': 'racing' } });
  assert.equal(bad.status, 422);
  assert.match(JSON.stringify(await bad.json()), /'horse-use' must be one of family, competition/);
  const dog = await call('POST', '/v1/animals', 'registrar', { ...mare, species: 'dog', name: 'Rex', fields: { 'horse-use': 'family' } });
  assert.equal(dog.status, 422);

  const res = await call('POST', '/v1/animals', 'registrar', { ...mare, fields: { 'horse-use': 'competition' } });
  assert.equal(res.status, 201);
  const a = (await res.json()) as any;
  valid(record, a);
  assert.deepEqual(a.fields, { 'horse-use': 'competition' });
});
