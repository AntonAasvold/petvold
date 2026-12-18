/** Example data for tests and the dev server. Made up (ADR 0009). */
import type { PriceTermsContent, PriceTermsV2Content, TariffContent, TariffV2Content } from './index.ts';

/** A made-up Swedish dog tariff (ADR 0009). */
export const TARIFF: TariffContent = {
  market: 'SE',
  currency: 'SEK',
  basePremiums: [
    { species: 'dog', annualLimit: 3_000_000, amount: 240_000 },
    { species: 'dog', annualLimit: 6_000_000, amount: 300_000 },
  ],
  ageBands: [
    { species: 'dog', fromYears: 0, bp: 9_000 },
    { species: 'dog', fromYears: 3, bp: 10_000 },
    { species: 'dog', fromYears: 7, bp: 13_000 },
    { species: 'dog', fromYears: 10, bp: 16_000 },
  ],
  breedGroups: { 'dog-labrador-retriever': 'B', 'dog-bulldog': 'C' },
  defaultBreedGroup: 'A',
  breedGroupFactors: { A: 10_000, B: 11_000, C: 13_000 },
  deductibleFactors: { standard: 10_000, high: 8_500 },
  zones: { '1': 'city', '41': 'city', '411': 'centre' },
  defaultZone: 'rural',
  zoneFactors: { city: 11_500, centre: 12_000, rural: 9_500 },
  minimumAnnual: 120_000,
  roundTo: 100,
  // Life cover (ADR 0043): 3 % of the sum a year to 6 years, then 4.5 %.
  lifeRates: [
    { species: 'dog', fromYears: 0, bp: 300 },
    { species: 'dog', fromYears: 6, bp: 450 },
  ],
};

/** Made-up Swedish price terms: 10 % from the second animal in a group, and a campaign. */
export const PRICE_TERMS: PriceTermsContent = {
  market: 'SE',
  currency: 'SEK',
  groupDiscounts: [
    { kind: 'any', fromMember: 2, bp: 1_000 },
    { kind: 'litter', fromMember: 2, bp: 1_500 },
  ],
  campaigns: [{ code: 'PUPPY2026', validFrom: '2026-01-01', validTo: '2027-01-01', bp: 2_000, newPoliciesOnly: true }],
  maxTotalDiscountBp: 3_000,
};

/**
 * A made-up tariff.v2 (ADR 0045, ADR 0009) for dogs and horses: age grouped
 * into bands and crossed with the breed's risk group, neutering, the
 * deductible, the zone, and for horses a price field for their use.
 */
export const TARIFF_V2: TariffV2Content = {
  market: 'SE',
  currency: 'SEK',
  base: {
    facts: ['animal.species', 'cover.annualLimit'],
    rows: [
      { values: ['dog', 6_000_000], amount: 300_000 },
      { values: ['horse', 6_000_000], amount: 500_000 },
    ],
  },
  zones: { prefixes: { '1': 'city', '41': 'city' }, default: 'rural' },
  derived: [
    { code: 'risk', kind: 'map', fact: 'animal.breed', values: { 'dog-bulldog': 'high' }, default: 'normal' },
    { code: 'age-group', kind: 'bands', fact: 'animal.ageYears', bands: [{ from: 0, value: 'young' }, { from: 7, value: 'senior' }] },
  ],
  factors: [
    {
      code: 'age-risk',
      labels: { en: 'Age and breed group', de: 'Alter und Rassegruppe' },
      kind: 'grid',
      facts: ['derived.age-group', 'derived.risk'],
      values: { young: { normal: 10_000, high: 12_000 }, senior: { normal: 13_000, high: 17_000 } },
    },
    { code: 'neutered', labels: { en: 'Neutered' }, kind: 'map', fact: 'animal.neutered', values: { true: 9_500 }, default: 10_000 },
    { code: 'deductible', kind: 'map', fact: 'cover.deductible', values: { standard: 10_000, high: 8_500 } },
    { code: 'zone', kind: 'map', fact: 'holder.zone', values: { city: 11_500, rural: 9_500 } },
    {
      code: 'competition',
      labels: { en: 'Competition horse' },
      when: { all: [{ fact: 'animal.species', op: 'eq', value: 'horse' }, { fact: 'animal.field.usage', op: 'eq', value: 'competition' }] },
      kind: 'map',
      fact: 'animal.field.usage',
      values: { competition: 14_000 },
    },
  ],
  minimumAnnual: 120_000,
  roundTo: 100,
};

/**
 * Made-up price-terms.v2 (ADR 0045, ADR 0009): the group discounts of
 * PRICE_TERMS, a discount for loyal customers or for customers with more
 * policies (the better of them), 100 kr a year for paying by autogiro, and the
 * campaign for new policies.
 */
export const PRICE_TERMS_V2: PriceTermsV2Content = {
  market: 'SE',
  currency: 'SEK',
  rules: [
    {
      code: 'litter',
      labels: { en: 'Litter discount' },
      when: { all: [{ fact: 'group.kind', op: 'eq', value: 'litter' }, { fact: 'group.memberNo', op: 'gte', value: 2 }] },
      effect: { bp: 1_500 },
      exclusive: 'group',
    },
    { code: 'household', when: { fact: 'group.memberNo', op: 'gte', value: 2 }, effect: { bp: 1_000 }, exclusive: 'group' },
    { code: 'loyal', labels: { en: 'Customer for three years' }, when: { fact: 'holder.tenureYears', op: 'gte', value: 3 }, effect: { bp: 500 }, exclusive: 'loyalty' },
    { code: 'more-policies', when: { fact: 'holder.otherActivePolicies', op: 'gte', value: 1 }, effect: { bp: 700 }, exclusive: 'loyalty' },
    { code: 'autogiro', labels: { en: 'Autogiro' }, when: { fact: 'holder.paymentMethod', op: 'eq', value: 'autogiro' }, effect: { amount: 10_000 } },
    {
      code: 'puppy2026',
      validFrom: '2026-01-01',
      validTo: '2027-01-01',
      when: { all: [{ fact: 'sale.campaignCode', op: 'eq', value: 'PUPPY2026' }, { fact: 'term.transaction', op: 'eq', value: 'issue' }] },
      effect: { bp: 2_000 },
    },
  ],
  maxTotalDiscountBp: 3_000,
};
