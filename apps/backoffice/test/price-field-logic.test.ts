import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  definitionBody,
  definitionFormFrom,
  definitionProblems,
  emptyDefinition,
  fieldProblems,
  fieldValues,
  fieldsFor,
  fieldsText,
  sameValues,
  type PriceFieldItem,
} from '../src/price-field-logic.ts';
import { currentFields, changeBody } from '../src/policy-form.ts';
import { referenceBody, referenceProblems } from '../src/reference-logic.ts';

const horseUse: PriceFieldItem = {
  code: 'horse-use',
  label: 'Use',
  active: true,
  definition: {
    appliesTo: 'animal',
    type: 'code',
    species: ['horse'],
    codes: [
      { code: 'family', labels: { sv: 'Familj', en: 'Family' }, active: true },
      { code: 'competition', labels: { sv: 'Sport', en: 'Competition' }, active: true },
      { code: 'breeding', labels: { en: 'Breeding' }, active: false },
    ],
  },
};
const litters: PriceFieldItem = { code: 'litters', label: 'Litters', active: true, definition: { appliesTo: 'animal', type: 'integer', min: 0, max: 10 } };
const oldField: PriceFieldItem = { code: 'old', label: 'Old', active: false, definition: { appliesTo: 'animal', type: 'boolean' } };
const serviceDog: PriceFieldItem = { code: 'service-dog', label: 'Service dog', active: true, definition: { appliesTo: 'policy', type: 'boolean' } };
const all = [horseUse, litters, oldField, serviceDog];

test('a price field definition goes to a form and back, and a code is never removed (ADR 0045)', () => {
  const f = definitionFormFrom(horseUse.definition!);
  assert.equal(f.codes, 'family; Familj; Family\ncompetition; Sport; Competition\nbreeding; ; Breeding; inactive');
  assert.equal(f.species, 'horse');
  assert.deepEqual(definitionProblems(f, horseUse.definition), []);
  assert.deepEqual(definitionBody(f), horseUse.definition);
  assert.deepEqual(definitionProblems({ ...f, codes: 'family; Familj; Family' }, horseUse.definition), ['priceField.codeRemoved']);
  assert.deepEqual(definitionProblems({ ...f, codes: 'Family; Familj' }), ['priceField.badCodes'], 'codes are small letters');
  assert.deepEqual(definitionProblems({ ...f, codes: 'family' }), ['priceField.badCodes'], 'a code needs a label');
  assert.deepEqual(definitionProblems({ ...f, codes: '' }), ['priceField.badCodes']);
  assert.deepEqual(definitionProblems({ ...emptyDefinition(), type: 'integer', min: '5', max: '2' }), ['priceField.badRange']);
  assert.deepEqual(definitionBody({ ...emptyDefinition(), type: 'integer', min: '0', max: '' }), { appliesTo: 'animal', type: 'integer', min: 0 });
  assert.deepEqual(definitionBody({ ...emptyDefinition(), appliesTo: 'policy', species: 'dog' }), { appliesTo: 'policy', type: 'boolean' }, 'species only for an animal field');
});

test('a price field is reference data with a definition, which only it has', () => {
  const form = { code: 'service-dog', labels: { en: 'Service dog' }, parent: '', active: true, reason: '', definition: { ...emptyDefinition(), appliesTo: 'policy' as const } };
  assert.deepEqual(referenceProblems('price-field', form, true), []);
  assert.deepEqual(referenceBody('price-field', form), { labels: { en: 'Service dog' }, active: true, definition: { appliesTo: 'policy', type: 'boolean' } });
  assert.deepEqual(referenceProblems('price-field', { ...form, definition: { ...form.definition, type: 'code' } }, true), ['definition']);
  assert.deepEqual(Object.keys(referenceBody('sex', form)), ['labels', 'active']);
});

test('the fields shown are the active ones that apply, and any that already has a value', () => {
  assert.deepEqual(fieldsFor(all, 'animal', 'dog').map((i) => i.code), ['litters']);
  assert.deepEqual(fieldsFor(all, 'animal', 'horse').map((i) => i.code), ['horse-use', 'litters']);
  assert.deepEqual(fieldsFor(all, 'animal', 'dog', { old: true }).map((i) => i.code), ['litters', 'old']);
  assert.deepEqual(fieldsFor(all, 'policy', undefined).map((i) => i.code), ['service-dog']);
});

test('values are text in the form, checked by type, and every value is sent', () => {
  const shown = fieldsFor(all, 'animal', 'horse', { old: true });
  const text = { ...fieldsText({ old: true, 'horse-use': 'family' }), litters: '3' };
  assert.deepEqual(text, { old: 'true', 'horse-use': 'family', litters: '3' });
  assert.deepEqual(fieldProblems(shown, text), []);
  assert.deepEqual(fieldProblems(shown, { ...text, litters: '11', 'horse-use': 'racing' }), ['horse-use', 'litters']);
  assert.deepEqual(fieldValues(shown, text, { old: true, unknown: 1 }), { old: true, unknown: 1, 'horse-use': 'family', litters: 3 }, 'one not shown is kept');
  assert.deepEqual(fieldValues(shown, { ...text, old: '' }, { old: true }), { 'horse-use': 'family', litters: 3 }, 'an empty one is removed');
  assert.ok(sameValues({ a: 1, b: true }, { b: true, a: 1 }));
  assert.ok(!sameValues({ a: 1 }, { a: 1, b: true }));
});

test('a policy has the fields of its last change, and a change sends them only when given (ADR 0045)', () => {
  assert.deepEqual(currentFields({ fields: { 'service-dog': true } }), { 'service-dog': true });
  assert.deepEqual(currentFields({ fields: { 'service-dog': true }, changes: [{}] }), {}, 'a change holds all of them');
  assert.deepEqual(currentFields({ changes: [{ fields: { 'service-dog': false } }] }), { 'service-dog': false });
  const change = { from: '2026-12-20', annualLimit: null, deductible: '', premium: '', reason: 'Now a service dog' };
  assert.equal('fields' in changeBody(change, true, 'SEK'), false);
  assert.deepEqual(changeBody({ ...change, fields: { 'service-dog': true } }, true, 'SEK').fields, { 'service-dog': true });
});
