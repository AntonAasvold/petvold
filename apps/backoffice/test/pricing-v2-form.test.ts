import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRICE_TERMS_V2, TARIFF_V2 } from '@petvold/pricing-core/fixtures';
import {
  conditionFormFrom,
  conditionOf,
  conditionText,
  emptyFactor,
  emptyRule,
  factChoices,
  isPriceTermsV2,
  isTariffV2,
  moved,
  priceTermsV2ContentFrom,
  priceTermsV2FormFrom,
  priceTermsV2FormProblems,
  tariffV2ContentFrom,
  tariffV2FormFrom,
  tariffV2FormProblems,
  type FactTypes,
} from '../src/pricing-v2-form.ts';
import { isPriceTerms, isTariff } from '../src/pricing-form.ts';

const types: FactTypes = {
  'animal.species': 'code',
  'animal.breed': 'code',
  'animal.neutered': 'boolean',
  'animal.ageYears': 'integer',
  'cover.annualLimit': 'integer',
  'cover.deductible': 'code',
  'holder.zone': 'code',
  'group.kind': 'code',
  'group.memberNo': 'integer',
  'holder.tenureYears': 'integer',
  'holder.otherActivePolicies': 'integer',
  'holder.paymentMethod': 'code',
  'sale.campaignCode': 'code',
  'term.transaction': 'code',
};

test('a tariff.v2 is told from a tariff.v1, and price-terms.v2 from v1', () => {
  assert.equal(isTariffV2(TARIFF_V2), true);
  assert.equal(isTariff(TARIFF_V2), false);
  assert.equal(isPriceTermsV2(PRICE_TERMS_V2), true);
  assert.equal(isPriceTerms(PRICE_TERMS_V2), false);
  assert.equal(isTariffV2(PRICE_TERMS_V2), false);
});

test('a tariff.v2 through the form gives the same content back', () => {
  const f = tariffV2FormFrom(TARIFF_V2);
  // The annual limit is money: shown in major units, not minor.
  assert.equal(f.baseRows, 'dog; 60000; 3000\nhorse; 60000; 5000');
  assert.equal(f.factors[0]!.table, 'young; normal; 1\nyoung; high; 1.2\nsenior; normal; 1.3\nsenior; high; 1.7');
  assert.equal(f.factors[1]!.table, 'true = 0.95');
  assert.equal(f.factors[1]!.default, '1');
  assert.deepEqual(f.factors[4]!.when, {
    join: 'all',
    rows: [
      { fact: 'animal.species', op: 'eq', value: 'horse' },
      { fact: 'animal.field.usage', op: 'eq', value: 'competition' },
    ],
  });
  assert.deepEqual(tariffV2FormProblems(f, types), []);
  assert.deepEqual(tariffV2ContentFrom(f, types, TARIFF_V2), TARIFF_V2);
});

test('price-terms.v2 through the form gives the same content back', () => {
  const f = priceTermsV2FormFrom(PRICE_TERMS_V2);
  const autogiro = f.rules.find((r) => r.code === 'autogiro')!;
  assert.equal(autogiro.effect, 'amount');
  assert.equal(autogiro.value, '100');
  assert.deepEqual(priceTermsV2FormProblems(f, types), []);
  assert.deepEqual(priceTermsV2ContentFrom(f, types, PRICE_TERMS_V2), PRICE_TERMS_V2);
});

test('a condition row is read by its fact type, and a deeper condition is kept', () => {
  const rows = (value: string, op: 'eq' | 'in' | 'between' = 'eq', fact = 'group.memberNo') => ({ join: 'all' as const, rows: [{ fact, op, value }] });
  assert.deepEqual(conditionOf(rows('2'), types, 'SEK'), { fact: 'group.memberNo', op: 'eq', value: 2 });
  assert.equal(conditionOf(rows('two'), types, 'SEK'), null);
  assert.deepEqual(conditionOf(rows('2, 5', 'between'), types, 'SEK'), { fact: 'group.memberNo', op: 'between', value: [2, 5] });
  assert.equal(conditionOf(rows('2', 'between'), types, 'SEK'), null);
  assert.deepEqual(conditionOf(rows('true', 'eq', 'animal.neutered'), types, 'SEK'), { fact: 'animal.neutered', op: 'eq', value: true });
  assert.deepEqual(conditionOf(rows('30000, 60000', 'in', 'cover.annualLimit'), types, 'SEK'), { fact: 'cover.annualLimit', op: 'in', value: [3_000_000, 6_000_000] });
  assert.equal(conditionOf({ join: 'any', rows: [] }, types, 'SEK'), undefined);

  const deep = { not: { fact: 'animal.species', op: 'eq', value: 'cat' } };
  const kept = conditionFormFrom(deep, 'SEK');
  assert.deepEqual(kept.rows, []);
  assert.deepEqual(conditionOf(kept, types, 'SEK'), deep);
  assert.equal(conditionText(deep, 'SEK'), '…');
  assert.equal(conditionText(PRICE_TERMS_V2.rules[0]!.when, 'SEK'), 'group.kind = litter & group.memberNo ≥ 2');
});

test('the form names the factor or rule that is wrong', () => {
  const f = tariffV2FormFrom(TARIFF_V2);
  const bad = { ...f, factors: [...f.factors, { ...emptyFactor(), code: 'size', fact: 'animal.ageYears', kind: 'bands' as const, table: 'young = 1.2' }] };
  assert.deepEqual(tariffV2FormProblems(bad, types), ['tariff2.badFactor|size']);
  const twice = { ...f, factors: [...f.factors, f.factors[1]!] };
  assert.deepEqual(tariffV2FormProblems(twice, types), ['tariff2.sameCode|neutered']);
  const noBase = { ...f, baseRows: 'dog; 3000' };
  assert.deepEqual(tariffV2FormProblems(noBase, types), ['tariff2.badBase']);

  const t = priceTermsV2FormFrom(PRICE_TERMS_V2);
  const rule = { ...emptyRule(), code: 'spring', value: '10', validFrom: '2027-04-01', validTo: '2027-03-01' };
  assert.deepEqual(priceTermsV2FormProblems({ ...t, rules: [...t.rules, rule] }, types), ['terms2.badRule|spring']);
  const cond = { ...rule, validTo: '', when: { join: 'all' as const, rows: [{ fact: 'group.memberNo', op: 'gte' as const, value: 'x' }] } };
  assert.deepEqual(priceTermsV2FormProblems({ ...t, rules: [...t.rules, cond] }, types), ['price.badCondition|spring']);
});

test('a factor may read the catalog and the groupings; factors move in order', () => {
  const f = tariffV2FormFrom(TARIFF_V2);
  assert.deepEqual(factChoices(['animal.breed'], f.derived), ['animal.breed', 'derived.risk', 'derived.age-group']);
  assert.deepEqual(moved(['a', 'b', 'c'], 2, -1), ['a', 'c', 'b']);
  assert.deepEqual(moved(['a', 'b', 'c'], 0, -1), ['a', 'b', 'c']);
});
