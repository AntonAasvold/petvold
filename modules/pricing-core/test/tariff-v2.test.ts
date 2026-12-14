import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  conditionProblems,
  factCatalog,
  holds,
  price,
  PricingError,
  tariffCoverage,
  tariffV2Facts,
  tariffV2From,
  validateTariff,
  validateTariffV2,
  type Condition,
  type PriceInput,
  type TariffContent,
  type TariffV2Content,
} from '../src/index.ts';
import { PRICE_TERMS, TARIFF, TARIFF_V2 } from '../src/fixtures.ts';

const ref = { series: 'SE-TARIFF-V2', version: 1, checksum: 'abc' };
const usage = { code: 'usage', active: true, definition: { appliesTo: 'animal' as const, type: 'code' as const, codes: [{ code: 'family' }, { code: 'competition' }] } };
const catalog = factCatalog([usage]);
const bella: PriceInput = {
  market: 'SE',
  species: 'dog',
  breed: 'dog-labrador-retriever',
  birthDate: '2019-03-14',
  startDate: '2026-04-01',
  endDate: '2027-04-01',
  annualLimit: 6_000_000,
  deductibleOption: 'standard',
  postalCode: '111 22',
  facts: { 'animal.neutered': true },
};
const blixt: PriceInput = {
  market: 'SE',
  species: 'horse',
  birthDate: '2022-01-10',
  startDate: '2026-04-01',
  endDate: '2027-04-01',
  annualLimit: 6_000_000,
  deductibleOption: 'high',
  postalCode: '981 32',
  facts: { 'animal.neutered': false, 'animal.field.usage': 'competition' },
};

test('conditions: comparisons, combinations, and a fact that is not known never holds', () => {
  const facts: Record<string, string | number | boolean> = { 'animal.species': 'horse', 'animal.ageYears': 7, 'animal.neutered': true };
  const read = (k: string) => facts[k];
  const yes: Condition[] = [
    { fact: 'animal.species', op: 'eq', value: 'horse' },
    { fact: 'animal.species', op: 'in', value: ['dog', 'horse'] },
    { fact: 'animal.ageYears', op: 'gte', value: 7 },
    { fact: 'animal.ageYears', op: 'between', value: [3, 7] },
    { all: [{ fact: 'animal.neutered', op: 'eq', value: true }, { fact: 'animal.ageYears', op: 'lt', value: 8 }] },
    { any: [{ fact: 'animal.breed', op: 'eq', value: 'x' }, { fact: 'animal.species', op: 'ne', value: 'dog' }] },
    { not: { fact: 'animal.breed', op: 'eq', value: 'x' } },
  ];
  const no: Condition[] = [
    { fact: 'animal.ageYears', op: 'lt', value: 7 },
    { fact: 'animal.ageYears', op: 'between', value: [8, 10] },
    { fact: 'animal.breed', op: 'ne', value: 'x' },
    { fact: 'animal.species', op: 'gte', value: 3 },
  ];
  for (const c of yes) assert.equal(holds(c, read), true, JSON.stringify(c));
  for (const c of no) assert.equal(holds(c, read), false, JSON.stringify(c));

  const read2: string[] = [];
  holds({ all: [{ fact: 'animal.species', op: 'eq', value: 'dog' }, { fact: 'animal.ageYears', op: 'gte', value: 1 }] }, (k) => (read2.push(k), facts[k]));
  assert.deepEqual(read2, ['animal.species'], 'all stops at the first that does not hold');
});

test('conditions are checked against the catalog: the fact, the operator for its type, and its values', () => {
  const facts = new Map(catalog.map((d) => [d.key, d]));
  assert.deepEqual(conditionProblems({ fact: 'animal.field.usage', op: 'eq', value: 'competition' }, facts), []);
  assert.deepEqual(conditionProblems({ fact: 'holder.sex', op: 'eq', value: 'f' }, facts), ["The fact 'holder.sex' is not in the catalog"]);
  assert.deepEqual(conditionProblems({ fact: 'animal.breed', op: 'gte', value: 'a' }, facts), ['The operator gte does not fit animal.breed, which is a code']);
  assert.deepEqual(conditionProblems({ fact: 'animal.neutered', op: 'eq', value: 'yes' }, facts), ['animal.neutered takes true or false, not "yes"']);
  assert.deepEqual(conditionProblems({ fact: 'term.paymentInterval', op: 'in', value: ['month', 'week'] }, facts), ["term.paymentInterval has no code 'week'"]);
  assert.deepEqual(conditionProblems({ fact: 'animal.field.usage', op: 'eq', value: 'racing' }, facts), ["animal.field.usage has no code 'racing'"]);
  assert.deepEqual(conditionProblems({ fact: 'animal.ageYears', op: 'between', value: [9, 3] }, facts), ['between on animal.ageYears needs the lower value first']);
  assert.deepEqual(conditionProblems({ all: [] }, facts), ['all needs at least one condition']);
  const deep = { not: { all: [{ any: [{ not: { fact: 'animal.ageYears', op: 'gte', value: 1 } }] }] } };
  assert.deepEqual(conditionProblems(deep, facts), ['Conditions are at most 3 combinations deep']);
  assert.deepEqual(conditionProblems({ fact: 'animal.ageYears', op: 'gte', value: 1, also: 1 }, facts), ["Unknown field 'also' in a condition"]);
});

test('Bella with tariff.v2: base × age and breed group × neutered × deductible × zone, every step in the breakdown', () => {
  const r = price({ content: TARIFF_V2, ref }, bella);
  assert.deepEqual(r.breakdown.map((s) => [s.code, s.factor ?? null, s.value, s.basis ?? null, s.amount]), [
    ['base', null, 300_000, null, 300_000],
    ['factor', 'age-risk', 13_000, 'senior × normal', 390_000],
    ['factor', 'neutered', 9_500, 'true', 370_500],
    ['factor', 'deductible', 10_000, 'standard', 370_500],
    ['factor', 'zone', 11_500, 'city', 426_075],
    ['rounding', null, 100, null, 426_100],
    ['term', null, 365, 365, 426_100],
  ]);
  assert.equal(r.annualPremium, 426_100);
  assert.equal(r.facts.zone, 'city');
  assert.equal(r.facts.breedGroup, undefined);
  // Only what the tariff read: not the price field, since the competition factor's condition stopped at the species.
  assert.deepEqual(r.facts.used, {
    'animal.species': 'dog',
    'cover.annualLimit': 6_000_000,
    'animal.ageYears': 7,
    'animal.breed': 'dog-labrador-retriever',
    'animal.neutered': true,
    'cover.deductible': 'standard',
    'holder.zone': 'city',
  });
});

test('a competition horse: a price field in a condition and a factor; a fact that is missing is kept as null', () => {
  const r = price({ content: TARIFF_V2, ref }, blixt);
  assert.deepEqual(r.breakdown.filter((s) => s.code === 'factor').map((s) => [s.factor, s.value]), [
    ['age-risk', 10_000],
    ['neutered', 10_000],
    ['deductible', 8_500],
    ['zone', 9_500],
    ['competition', 14_000],
  ]);
  assert.equal(r.annualPremium, 565_300);
  assert.equal(r.facts.used?.['animal.breed'], null);
  assert.equal(r.facts.used?.['animal.field.usage'], 'competition');

  const family = price({ content: TARIFF_V2, ref }, { ...blixt, facts: { 'animal.neutered': false, 'animal.field.usage': 'family' } });
  assert.equal(family.breakdown.some((s) => s.factor === 'competition'), false);
  assert.notEqual(family.inputHash, r.inputHash);
});

test('the same facts read give the same hash; a fact the tariff did not read does not change it', () => {
  const a = price({ content: TARIFF_V2, ref }, bella);
  assert.equal(price({ content: TARIFF_V2, ref }, { ...bella, facts: { 'animal.neutered': true, 'holder.paymentMethod': 'autogiro' } }).inputHash, a.inputHash);
  assert.notEqual(price({ content: TARIFF_V2, ref }, { ...bella, facts: { 'animal.neutered': false } }).inputHash, a.inputHash);
  // Recomputed from the zone instead of the postal code.
  const { postalCode: _p, ...rest } = bella;
  assert.equal(price({ content: TARIFF_V2, ref }, { ...rest, zone: 'city' }).inputHash, a.inputHash);
});

test('a value without a factor and no default cannot be priced; nor can a fact the input already gives', () => {
  assert.throws(() => price({ content: TARIFF_V2, ref }, { ...bella, deductibleOption: 'none' }), (e: Error) => e instanceof PricingError && /no factor deductible for none/.test(e.message));
  assert.throws(() => price({ content: TARIFF_V2, ref }, { ...bella, annualLimit: 1 }), /no base premium for animal.species = dog, cover.annualLimit = 1/);
  assert.throws(() => price({ content: TARIFF_V2, ref }, { ...bella, facts: { 'animal.ageYears': 2 } }), /comes from the price input/);
});

test('price terms apply after a tariff.v2 as after a tariff.v1', () => {
  const r = price({ content: TARIFF_V2, ref }, { ...bella, group: { kind: 'litter', memberNo: 2 } }, { content: PRICE_TERMS });
  assert.equal(r.basePremium, 426_100);
  assert.equal(r.facts.discountBp, 1_500);
  assert.equal(r.annualPremium, 362_200);
  assert.equal(r.facts.used?.['group.kind'], undefined, 'price terms v1 read the group from the input, not through the tariff');
});

const twoSpecies: TariffContent = {
  ...TARIFF,
  basePremiums: [...TARIFF.basePremiums, { species: 'cat', annualLimit: 3_000_000, amount: 150_000 }],
  ageBands: [...TARIFF.ageBands, { species: 'cat', fromYears: 0, bp: 10_000 }, { species: 'cat', fromYears: 9, bp: 14_000 }],
  lifeRates: [...TARIFF.lifeRates!, { species: 'cat', fromYears: 0, bp: 250 }],
};

test('a tariff.v1 converted to tariff.v2 is valid and gives the same price, step by step', () => {
  for (const v1 of [TARIFF, twoSpecies]) {
    const v2 = tariffV2From(v1);
    assert.deepEqual(validateTariff(v1), []);
    assert.deepEqual(validateTariffV2(v2), []);
    const inputs: PriceInput[] = [];
    for (const species of v1 === TARIFF ? ['dog'] : ['dog', 'cat']) {
      for (const birthDate of ['2026-01-01', '2023-05-05', '2019-03-14', '2015-02-01', '2008-08-08']) {
        for (const breed of [undefined, 'dog-labrador-retriever', 'dog-bulldog', 'unknown']) {
          for (const postalCode of [undefined, '111 22', '41101', '41120', '98132']) {
            for (const deductibleOption of ['standard', 'high']) {
              const limits = v1.basePremiums.filter((b) => b.species === species).map((b) => b.annualLimit);
              for (const annualLimit of limits) {
                inputs.push({
                  market: 'SE',
                  species,
                  ...(breed ? { breed } : {}),
                  birthDate,
                  startDate: '2026-04-01',
                  endDate: '2026-12-01',
                  annualLimit,
                  deductibleOption,
                  ...(postalCode ? { postalCode } : {}),
                  ...(birthDate === '2019-03-14' ? { life: { sum: 2_000_000, coverTo: '2026-10-01' } } : {}),
                });
              }
            }
          }
        }
      }
    }
    for (const input of inputs) {
      const a = price({ content: v1 }, input, { content: PRICE_TERMS });
      const b = price({ content: v2 }, input, { content: PRICE_TERMS });
      assert.deepEqual(
        b.breakdown.map((s) => s.amount),
        a.breakdown.map((s) => s.amount),
        JSON.stringify(input),
      );
      assert.deepEqual([b.basePremium, b.annualPremium, b.termPremium, b.facts.zone], [a.basePremium, a.annualPremium, a.termPremium, a.facts.zone]);
    }
    assert.ok(inputs.length > 100);
  }
});

test('tariff.v2 is checked against the catalog with the price fields', () => {
  assert.deepEqual(validateTariffV2(TARIFF_V2, catalog), []);
  assert.deepEqual(validateTariffV2(TARIFF_V2), ["The factor competition: The fact 'animal.field.usage' is not in the catalog"]);
  const bad = (change: Partial<TariffV2Content>) => validateTariffV2({ ...TARIFF_V2, ...change }, catalog);
  assert.deepEqual(bad({ factors: [{ code: 'neutered', kind: 'map', fact: 'animal.neutered', values: { yes: 9_500 } }] }), ['The factor neutered: animal.neutered takes true or false, not "yes"']);
  assert.deepEqual(bad({ factors: [{ code: 'zone', kind: 'map', fact: 'holder.zone', values: { suburb: 10_000 } }] }), ["The factor zone: holder.zone has no code 'suburb'"]);
  assert.deepEqual(bad({ factors: [{ code: 'breed', kind: 'bands', fact: 'animal.breed', bands: [{ from: 0, bp: 10_000 }] }] }), ['The factor breed: bands need a whole number, and animal.breed is a code']);
  assert.deepEqual(bad({ factors: [{ code: 'x', kind: 'map', fact: 'derived.risk', values: { extreme: 10_000 } }] }), ["The factor x: derived.risk has no code 'extreme'"]);
  assert.deepEqual(bad({ factors: [{ code: 'Age', kind: 'bands', fact: 'animal.ageYears', bands: [{ from: 0, bp: 0 }] }] }), ["Invalid factor code 'Age': small letters, digits and hyphens"]);
  assert.deepEqual(
    bad({ derived: [{ code: 'a', kind: 'map', fact: 'derived.b', values: { x: 'y' } }, { code: 'b', kind: 'map', fact: 'animal.breed', values: { x: 'y' } }], factors: [] }),
    ["The derived fact a: The fact 'derived.b' is not in the catalog"],
  );
  assert.deepEqual(bad({ base: { facts: ['animal.species'], rows: [{ values: ['dog', 1], amount: 1 }] } }), ['A base row needs 1 value and an amount']);
  assert.deepEqual(validateTariffV2({ ...TARIFF_V2, extra: 1 } as unknown as TariffV2Content, catalog), ["Unknown field 'extra' in the tariff"]);
});

test('the facts a tariff.v2 reads, through its derived facts: what a channel must ask for', () => {
  assert.deepEqual(tariffV2Facts(TARIFF_V2), [
    'animal.species',
    'cover.annualLimit',
    'animal.ageYears',
    'animal.breed',
    'animal.neutered',
    'cover.deductible',
    'holder.zone',
    'animal.field.usage',
  ]);
});

test('coverage of a product by a tariff.v2', () => {
  const product = { market: 'SE', currency: 'SEK', species: ['dog', 'cat'], annualLimits: [6_000_000], deductibleOptions: ['standard', 'low'], life: true };
  assert.deepEqual(tariffCoverage(TARIFF_V2, product), ['No base premium for cat with annual limit 6000000', 'No factor for deductible low', 'No life rates for dog', 'No life rates for cat']);
  assert.deepEqual(tariffCoverage(tariffV2From(TARIFF), { ...product, species: ['dog'], annualLimits: [3_000_000], deductibleOptions: ['high'] }), []);
});
