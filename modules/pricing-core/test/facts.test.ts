import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BUILT_IN_FACTS, FACT_TYPES, factCatalog, fieldFactKey } from '../src/index.ts';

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
