import { test } from 'node:test';
import assert from 'node:assert/strict';
import { price, PricingError, priceTermsV2From, validatePriceTerms, validatePriceTermsV2, type PriceInput, type PriceTermsContent, type PriceTermsV2Content } from '../src/index.ts';
import { PRICE_TERMS, PRICE_TERMS_V2, TARIFF, TARIFF_V2 } from '../src/fixtures.ts';

const tariff = { content: TARIFF, ref: { series: 'SE-HUND-TARIFF', version: 1, checksum: 'abc' } };
const terms = { content: PRICE_TERMS_V2, ref: { series: 'SE-HUND-TERMS', version: 2, checksum: 'def' } };
// Bella: 4 934 kr a year before price terms (see price.test.ts).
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
};
const steps = (r: ReturnType<typeof price>) => r.breakdown.filter((s) => ['discount', 'discount-cap', 'amount-discount', 'minimum', 'rounding'].includes(s.code)).map((s) => [s.code, s.rule ?? null, s.value, s.amount]);

test('rules: the best in each exclusive group, the percentages together, then the amounts, then rounding', () => {
  const r = price(tariff, { ...bella, group: { kind: 'litter', memberNo: 2 }, facts: { 'holder.tenureYears': 4, 'holder.otherActivePolicies': 2, 'holder.paymentMethod': 'autogiro' } }, terms);
  assert.equal(r.basePremium, 493_400);
  assert.deepEqual(steps(r), [
    ['rounding', null, 100, 493_400],
    ['discount', 'litter', 1_500, 419_390],
    ['discount', 'more-policies', 700, 384_852],
    ['amount-discount', 'autogiro', 10_000, 374_852],
    ['rounding', null, 100, 374_900],
  ]);
  assert.deepEqual([r.annualPremium, r.facts.discountBp, r.facts.discountAmount], [374_900, 2_200, 10_000]);
  // What the rules read, and only that; the tariff is a tariff.v1, so the rest of its facts are not in `used`.
  assert.deepEqual(r.facts.used, {
    'group.kind': 'litter',
    'group.memberNo': 2,
    'holder.tenureYears': 4,
    'holder.otherActivePolicies': 2,
    'holder.paymentMethod': 'autogiro',
    'sale.campaignCode': null,
  });
});

test('the cap holds the percentages only; the amount comes after it', () => {
  const r = price(tariff, { ...bella, campaignCode: 'puppy2026', group: { kind: 'litter', memberNo: 3 }, facts: { 'holder.otherActivePolicies': 1, 'holder.paymentMethod': 'autogiro' } }, terms);
  assert.deepEqual(steps(r).slice(1), [
    ['discount', 'litter', 1_500, 419_390],
    ['discount', 'more-policies', 700, 384_852],
    ['discount', 'puppy2026', 2_000, 286_172],
    ['discount-cap', null, 3_000, 345_380],
    ['amount-discount', 'autogiro', 10_000, 335_380],
    ['rounding', null, 100, 335_400],
  ]);
});

test('no rule holds: the base price; a campaign code no rule asks for, or not on a renewal, is refused', () => {
  assert.equal(price(tariff, bella, terms).annualPremium, 493_400);
  assert.throws(() => price(tariff, { ...bella, campaignCode: 'NOPE' }, terms), (e: Error) => e instanceof PricingError && /NOPE is not valid/.test(e.message));
  assert.throws(() => price(tariff, { ...bella, campaignCode: 'PUPPY2026', transaction: 'renewal' }, terms), /PUPPY2026 is not valid/);
  assert.throws(() => price(tariff, { ...bella, campaignCode: 'PUPPY2026', startDate: '2027-01-01', endDate: '2028-01-01' }, terms), /not valid for this policy on 2027-01-01/);
});

test('an amount never takes the price below the minimum premium', () => {
  const big: PriceTermsV2Content = { ...PRICE_TERMS_V2, rules: [{ code: 'big', effect: { amount: 10_000_000 } }] };
  const r = price(tariff, bella, { content: big });
  assert.deepEqual(steps(r).slice(1), [
    ['amount-discount', 'big', 10_000_000, 0],
    ['minimum', null, 120_000, 120_000],
  ]);
  assert.equal(r.annualPremium, 120_000);
});

test('a fact a rule read changes the hash; with tariff.v2 the facts of both are kept together', () => {
  const a = price(tariff, { ...bella, facts: { 'holder.paymentMethod': 'invoice' } }, terms);
  const b = price(tariff, { ...bella, facts: { 'holder.paymentMethod': 'autogiro' } }, terms);
  assert.notEqual(a.inputHash, b.inputHash);
  // With tariff.v1 and price-terms.v1 the hash is as before price-terms.v2 existed.
  const old = price(tariff, bella, { content: PRICE_TERMS });
  assert.equal(old.facts.used, undefined);
  const v2 = price({ content: TARIFF_V2 }, { ...bella, facts: { 'animal.neutered': true, 'holder.paymentMethod': 'autogiro' } }, terms);
  assert.equal(v2.facts.used?.['animal.neutered'], true);
  assert.equal(v2.facts.used?.['holder.paymentMethod'], 'autogiro');
});

test('price-terms.v1 converted to price-terms.v2 is valid and gives the same price', () => {
  const v1s: PriceTermsContent[] = [
    PRICE_TERMS,
    { ...PRICE_TERMS, maxTotalDiscountBp: 1_200, campaigns: [...PRICE_TERMS.campaigns, { code: 'ALWAYS', validFrom: '2020-01-01', bp: 500, newPoliciesOnly: false }] },
  ];
  let compared = 0;
  for (const v1 of v1s) {
    const v2 = priceTermsV2From(v1);
    assert.deepEqual(validatePriceTerms(v1), []);
    assert.deepEqual(validatePriceTermsV2(v2), []);
    for (const group of [undefined, { kind: 'litter' as const, memberNo: 1 }, { kind: 'litter' as const, memberNo: 2 }, { kind: 'household' as const, memberNo: 3 }]) {
      for (const campaignCode of [undefined, 'PUPPY2026', 'puppy2026', 'ALWAYS', 'NOPE']) {
        for (const transaction of ['issue', 'change', 'renewal'] as const) {
          for (const startDate of ['2026-04-01', '2027-02-01']) {
            const input: PriceInput = { ...bella, startDate, endDate: startDate.replace(/^(\d{4})/, (y) => String(Number(y) + 1)), transaction, newPolicy: transaction === 'issue', ...(group ? { group } : {}), ...(campaignCode ? { campaignCode } : {}) };
            const run = (t: PriceTermsContent | PriceTermsV2Content) => {
              try {
                return price(tariff, input, { content: t });
              } catch (e) {
                return (e as Error).message;
              }
            };
            const a = run(v1);
            const b = run(v2);
            if (typeof a === 'string') assert.equal(b, a, JSON.stringify(input));
            else {
              assert.ok(typeof b !== 'string', `${JSON.stringify(input)}: ${b}`);
              assert.deepEqual([b.annualPremium, b.termPremium, b.facts.discountBp], [a.annualPremium, a.termPremium, a.facts.discountBp], JSON.stringify(input));
              assert.deepEqual(b.breakdown.map((s) => s.amount), a.breakdown.map((s) => s.amount));
            }
            compared++;
          }
        }
      }
    }
  }
  assert.ok(compared > 200);
});

test('price-terms.v2 is checked: the facts in the catalog, the effect, the period and unknown fields', () => {
  assert.deepEqual(validatePriceTermsV2(PRICE_TERMS_V2), []);
  const bad = (rules: unknown[], o: Record<string, unknown> = {}) => validatePriceTermsV2({ ...PRICE_TERMS_V2, rules, ...o } as PriceTermsV2Content);
  assert.deepEqual(bad([{ code: 'sex', when: { fact: 'holder.sex', op: 'eq', value: 'f' }, effect: { bp: 100 } }]), ["The rule sex: The fact 'holder.sex' is not in the catalog"]);
  assert.deepEqual(bad([{ code: 'x', effect: { bp: 100, amount: 1 } }]), ['The rule x: the effect is either bp or amount']);
  assert.deepEqual(bad([{ code: 'x', effect: { amount: 0 } }]), ['The rule x: the amount must be a positive whole number of minor units']);
  assert.deepEqual(bad([{ code: 'x', effect: { bp: 10_001 } }]), ['The rule x: the effect must be 0-10 000 basis points']);
  assert.deepEqual(bad([{ code: 'x', validFrom: '2026-02-01', validTo: '2026-01-01', effect: { bp: 1 } }]), ['The rule x: validTo must be a date after validFrom']);
  assert.deepEqual(bad([{ code: 'x', effect: { bp: 1 } }, { code: 'x', effect: { bp: 2 }, surcharge: true }]), ['The rule x is listed twice', "Unknown field 'surcharge' in the rule x"]);
  assert.deepEqual(bad([{ code: 'pay', when: { fact: 'holder.paymentMethod', op: 'eq', value: 'card' }, effect: { bp: 1 } }]), ["The rule pay: holder.paymentMethod has no code 'card'"]);
  assert.deepEqual(bad([], { groupDiscounts: [] }), ["Unknown field 'groupDiscounts' in the price terms"]);
});
