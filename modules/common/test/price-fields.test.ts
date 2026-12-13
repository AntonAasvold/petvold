import { test } from 'node:test';
import assert from 'node:assert/strict';
import { priceFieldDefinitionProblems, priceFieldValueProblems, sortedFieldValues, type PriceField } from '../src/index.ts';

const use: PriceField = {
  code: 'horse-use',
  active: true,
  definition: {
    appliesTo: 'animal',
    type: 'code',
    species: ['horse'],
    codes: [
      { code: 'family', labels: { en: 'Family' }, active: true },
      { code: 'racing', labels: { en: 'Racing' }, active: false },
    ],
  },
};
const km: PriceField = { code: 'km', active: true, definition: { appliesTo: 'policy', type: 'integer', min: 0, max: 100 } };
const old: PriceField = { code: 'old', active: false, definition: { appliesTo: 'policy', type: 'boolean' } };
const fields = new Map([use, km, old].map((f) => [f.code, f]));

test('a definition is checked, and a change keeps what it applies to, its type and its codes', () => {
  assert.deepEqual(priceFieldDefinitionProblems(use.definition), []);
  assert.deepEqual(priceFieldDefinitionProblems({ appliesTo: 'policy', type: 'code', codes: [] }), ['A field of type code needs at least one code']);
  assert.deepEqual(priceFieldDefinitionProblems({ appliesTo: 'policy', type: 'boolean', species: ['dog'] }), ['Only an animal field has species']);
  assert.deepEqual(priceFieldDefinitionProblems({ appliesTo: 'policy', type: 'boolean', min: 1 }), ['Only a field of type integer has min and max']);
  assert.deepEqual(
    priceFieldDefinitionProblems({ appliesTo: 'policy', type: 'integer' }, use.definition),
    ['appliesTo cannot change', 'type cannot change', "The code 'family' cannot be removed, set active to false", "The code 'racing' cannot be removed, set active to false"],
  );
});

test('values must be fields for the target and the species, of the right type', () => {
  assert.deepEqual(priceFieldValueProblems({ 'horse-use': 'family' }, fields, 'animal', { species: 'horse' }), []);
  assert.deepEqual(priceFieldValueProblems({ km: 100 }, fields, 'policy'), []);
  assert.deepEqual(priceFieldValueProblems({ km: 101 }, fields, 'policy'), ["'km' must be 0-100"]);
  assert.deepEqual(priceFieldValueProblems({ km: 1.5 }, fields, 'policy'), ["'km' must be an integer"]);
  assert.deepEqual(priceFieldValueProblems({ km: 5 }, fields, 'animal'), ["'km' is not a price field for the animal"]);
  assert.deepEqual(priceFieldValueProblems({ 'horse-use': 'family' }, fields, 'animal', { species: 'dog' }), ["'horse-use' is not a price field for the animal (dog)"]);
  assert.deepEqual(priceFieldValueProblems({ 'horse-use': 'show' }, fields, 'animal', { species: 'horse' }), ["'horse-use' must be one of family"]);
  assert.deepEqual(priceFieldValueProblems([] as never, fields, 'policy'), ['fields must be an object of field -> value']);
});

test('an inactive field or code is refused for new values, but a stored value keeps it', () => {
  assert.deepEqual(priceFieldValueProblems({ 'horse-use': 'racing' }, fields, 'animal', { species: 'horse' }), ["The code 'racing' of 'horse-use' is not active"]);
  assert.deepEqual(priceFieldValueProblems({ old: true }, fields, 'policy'), ["The price field 'old' is not active"]);
  assert.deepEqual(priceFieldValueProblems({ 'horse-use': 'racing' }, fields, 'animal', { species: 'horse', stored: { 'horse-use': 'racing' } }), []);
  assert.deepEqual(priceFieldValueProblems({ old: true, km: 3 }, fields, 'policy', { stored: { old: true } }), []);
});

test('values are kept with their keys in order, and an empty set is none', () => {
  assert.deepEqual(Object.keys(sortedFieldValues({ b: 1, a: true })!), ['a', 'b']);
  assert.equal(sortedFieldValues({}), undefined);
  assert.equal(sortedFieldValues(undefined), undefined);
});
