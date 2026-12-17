import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BUILT_IN_FACTS, FACT_TYPES, channelGives, factCatalog, fieldFactKey, priceTermsV2From, pricedFacts, tariffV2From } from '../src/index.ts';
import { PRICE_TERMS, TARIFF } from '../src/fixtures.ts';

test('the built-in facts have unique keys and known types, and nothing about the policyholder as a person (ADR 0045)', () => {
  const keys = BUILT_IN_FACTS.map((f) => f.key);
  assert.equal(new Set(keys).size, keys.length);
  for (const f of BUILT_IN_FACTS) {
    assert.ok((FACT_TYPES as readonly string[]).includes(f.type), f.key);
    assert.equal(f.type === 'code', f.codes !== undefined, f.key);
  }
  // Sex, age, citizenship or language of the policyholder may never affect the premium (directive 2004/113/EC, C-236/09).
  assert.deepEqual(keys.filter((k) => k.startsWith('holder.')), ['holder.zone', 'holder.tenureYears', 'holder.otherActivePolicies', 'holder.paymentMethod']);
});

test('price fields join the catalog after the built-in facts, by key', () => {
  const catalog = factCatalog([
    { code: 'service', active: true, definition: { appliesTo: 'policy', type: 'code', codes: [{ code: 'police' }] } },
    { code: 'horse-use', active: false, definition: { appliesTo: 'animal', type: 'code', codes: [{ code: 'family' }] } },
  ]);
  assert.deepEqual(catalog.slice(BUILT_IN_FACTS.length).map((f) => [f.key, f.owner, f.field, f.codes]), [
    ['animal.field.horse-use', 'animals', true, { values: ['family'] }],
    ['policy.field.service', 'policies', true, { values: ['police'] }],
  ]);
  assert.equal(fieldFactKey({ code: 'km', definition: { appliesTo: 'policy', type: 'integer' } }), 'policy.field.km');
});

test('the facts a tariff and its price terms read, of either model, and which a channel gives (ADR 0045)', () => {
  const v1 = pricedFacts(TARIFF, PRICE_TERMS);
  assert.deepEqual(v1, ['animal.species', 'cover.annualLimit', 'animal.ageYears', 'animal.breed', 'cover.deductible', 'holder.zone', 'group.memberNo', 'group.kind', 'sale.campaignCode', 'term.transaction']);
  assert.deepEqual(pricedFacts(tariffV2From(TARIFF), priceTermsV2From(PRICE_TERMS)), v1);
  assert.deepEqual(pricedFacts(TARIFF), v1.slice(0, 6));
  assert.deepEqual(
    ['animal.neutered', 'animal.field.horse-use', 'policy.field.service-dog', 'term.paymentInterval', 'holder.paymentMethod', 'sale.channel'].filter(channelGives).length,
    6,
  );
  assert.deepEqual(['animal.species', 'animal.ageYears', 'holder.zone', 'holder.tenureYears', 'term.transaction', 'sale.campaignCode', 'group.kind'].filter(channelGives), []);
});
