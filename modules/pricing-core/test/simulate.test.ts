import { test } from 'node:test';
import assert from 'node:assert/strict';
import { price, simulatePrices, type PriceInput, type StoredPrice, type TariffContent } from '../src/index.ts';
import { PRICE_TERMS, TARIFF } from '../src/fixtures.ts';

const tariffRef = { series: 'SE-HUND-TARIFF', version: 1, checksum: 'abc' };
const termsRef = { series: 'SE-HUND-TERMS', version: 1, checksum: 'def' };
const bella: PriceInput = {
  market: 'SE',
  species: 'dog',
  breed: 'dog-labrador-retriever',
  birthDate: '2019-03-14',
  startDate: '2026-04-01',
  endDate: '2027-04-01',
  annualLimit: 6_000_000,
  deductibleOption: 'standard',
  zone: 'city',
};

/** A price as the policy stores it: the input with the zone, and the result. */
function stored(input: PriceInput, extra: Partial<StoredPrice> = {}): StoredPrice {
  const result = price({ content: TARIFF, ref: tariffRef }, input, { content: PRICE_TERMS, ref: termsRef });
  return { policyId: 'pol_1', termNo: 1, from: input.startDate, input, result, ...extra };
}

const versions = new Map<string, TariffContent | typeof PRICE_TERMS>([
  ['SE-HUND-TARIFF@1', TARIFF],
  ['SE-HUND-TERMS@1', PRICE_TERMS],
]);

test('the version a price was made with gives the same price again (ADR 0018)', () => {
  const r = simulatePrices([stored(bella)], { kind: 'tariff', series: 'SE-HUND-TARIFF', version: 1, calculationModel: 'tariff.v1', content: TARIFF }, versions);
  assert.equal(r.kind, 'prices');
  assert.deepEqual([r.prices, r.changed, r.failed, r.items], [1, 0, 0, []]);
  assert.deepEqual(r.totals, [{ currency: 'SEK', prices: 1, storedAnnual: 493_400, simulatedAnnual: 493_400 }]);
});

test('a draft tariff with a higher city factor raises the price; the price terms stay at the stored version', () => {
  const draft: TariffContent = { ...TARIFF, zoneFactors: { ...TARIFF.zoneFactors, city: 12_500 } };
  const second = stored({ ...bella, group: { kind: 'household', memberNo: 2 } }, { policyId: 'pol_2' });
  const rural = stored({ ...bella, zone: 'rural' }, { policyId: 'pol_3', manual: true });
  const r = simulatePrices([stored(bella), second, rural], { kind: 'tariff', series: 'SE-HUND-TARIFF', version: 2, calculationModel: 'tariff.v1', content: draft }, versions);
  assert.equal(r.rulesVersion, 'SE-HUND-TARIFF@2');
  assert.deepEqual([r.prices, r.changed, r.failed], [3, 2, 0]);
  // 3 000 × 1.3 × 1.1 × 1.25 = 5 362.50, rounded to 5 363 kr; the second animal 10 % off, rounded again.
  assert.deepEqual(
    r.items.map((i) => [i.policyId, i.stored.version, i.stored.annualPremium, i.simulated?.annualPremium, i.annualDelta, i.manual]),
    [
      ['pol_1', 'SE-HUND-TARIFF@1', 493_400, 536_300, 42_900, false],
      ['pol_2', 'SE-HUND-TARIFF@1', 444_100, 482_700, 38_600, false],
    ],
  );
  assert.equal(r.totals[0]!.simulatedAnnual - r.totals[0]!.storedAnnual, 42_900 + 38_600);
});

test('a draft of the price terms is tried with the tariff the price had, and a price of another series is skipped', () => {
  const draft = { ...PRICE_TERMS, groupDiscounts: [{ kind: 'any' as const, fromMember: 2, bp: 2_000 }] };
  const other = { ...stored(bella, { policyId: 'pol_9' }) };
  other.result = { ...other.result, priceTerms: { ...termsRef, series: 'SE-KATT-TERMS' } };
  const r = simulatePrices(
    [stored(bella), stored({ ...bella, group: { kind: 'household', memberNo: 2 } }, { policyId: 'pol_2' }), other],
    { kind: 'price-terms', series: 'SE-HUND-TERMS', version: 2, calculationModel: 'price-terms.v1', content: draft },
    versions,
  );
  assert.deepEqual([r.prices, r.changed], [2, 1]);
  assert.deepEqual(r.items.map((i) => [i.policyId, i.stored.version, i.simulated?.annualPremium]), [['pol_2', 'SE-HUND-TERMS@1', 394_700]]);
});

test('a price the draft cannot work out is counted as failed with the reason, and kept out of the totals', () => {
  // The draft has no base premium for the higher limit.
  const draft: TariffContent = { ...TARIFF, basePremiums: TARIFF.basePremiums.filter((b) => b.annualLimit === 3_000_000) };
  const lower = stored({ ...bella, annualLimit: 3_000_000 }, { policyId: 'pol_2' });
  const r = simulatePrices([stored(bella), lower], { kind: 'tariff', series: 'SE-HUND-TARIFF', version: 2, calculationModel: 'tariff.v1', content: draft }, versions);
  assert.deepEqual([r.prices, r.changed, r.failed], [2, 0, 1]);
  assert.deepEqual([r.items[0]!.policyId, r.items[0]!.simulated, r.items[0]!.annualDelta], ['pol_1', undefined, 0]);
  assert.ok(r.items[0]!.problem);
  assert.deepEqual(r.totals, [{ currency: 'SEK', prices: 2, storedAnnual: lower.result.annualPremium, simulatedAnnual: lower.result.annualPremium }]);
});

test('a missing version the price had makes the price fail, not the simulation', () => {
  const r = simulatePrices(
    [stored(bella)],
    { kind: 'price-terms', series: 'SE-HUND-TERMS', version: 2, calculationModel: 'price-terms.v1', content: PRICE_TERMS },
    new Map(),
  );
  assert.deepEqual([r.failed, r.items[0]!.problem], [1, 'The version SE-HUND-TARIFF@1 the price had is not known']);
});
