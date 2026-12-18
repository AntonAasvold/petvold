/**
 * The fact catalog (ADR 0045): the only facts a price may depend on. Petvold
 * owns the built-in facts, read through ports from the module that owns each;
 * the insurer owns its price fields, defined in the reference data. Facts about
 * the policyholder as a person (sex, age, citizenship, language) are never in
 * the catalog, and a price field is only ever about the animal or the policy.
 *
 * Pure data and functions: no I/O and no text for users.
 */

export const FACT_TYPES = ['integer', 'boolean', 'code', 'date'] as const;
export type FactType = (typeof FACT_TYPES)[number];

/** When a price is made: a price indication, an issue, a change during the term, a renewal. */
export const PRICE_OCCASIONS = ['quote', 'issue', 'change', 'renewal'] as const;
export type PriceOccasion = (typeof PRICE_OCCASIONS)[number];

/** Where a fact's codes come from, so a condition on it can be checked. */
export type FactCodes =
  /** A kind of reference data, e.g. the breeds. */
  | { reference: 'species' | 'breed' | 'sex' }
  /** A fixed list owned by Petvold. */
  | { values: readonly string[] }
  /** The product's options, e.g. its deductible options. */
  | { product: 'deductible' }
  /** The tariff's own codes, e.g. its zones. */
  | { tariff: 'zone' }
  /** Whatever the caller gives, e.g. a campaign code. */
  | { free: true };

export interface FactDefinition {
  key: string;
  type: FactType;
  /** The module that owns the fact, which a port reads it from. */
  owner: 'animals' | 'policies' | 'parties' | 'billing' | 'catalog' | 'sales';
  occasions: readonly PriceOccasion[];
  /** For type code: where the codes come from. */
  codes?: FactCodes;
  /** A price field (ADR 0045), not a built-in fact. */
  field?: boolean;
}

const ALL: readonly PriceOccasion[] = PRICE_OCCASIONS;

/** The built-in facts, in the order of the ADR's table. A new one needs code: a port that reads it. */
export const BUILT_IN_FACTS: readonly FactDefinition[] = [
  { key: 'animal.species', type: 'code', owner: 'animals', occasions: ALL, codes: { reference: 'species' } },
  { key: 'animal.breed', type: 'code', owner: 'animals', occasions: ALL, codes: { reference: 'breed' } },
  { key: 'animal.sex', type: 'code', owner: 'animals', occasions: ALL, codes: { reference: 'sex' } },
  { key: 'animal.neutered', type: 'boolean', owner: 'animals', occasions: ALL },
  { key: 'animal.ageYears', type: 'integer', owner: 'animals', occasions: ALL },
  { key: 'animal.ageMonths', type: 'integer', owner: 'animals', occasions: ALL },
  { key: 'cover.annualLimit', type: 'integer', owner: 'policies', occasions: ALL },
  { key: 'cover.deductible', type: 'code', owner: 'policies', occasions: ALL, codes: { product: 'deductible' } },
  { key: 'cover.life', type: 'boolean', owner: 'policies', occasions: ALL },
  { key: 'term.months', type: 'integer', owner: 'policies', occasions: ALL },
  { key: 'term.paymentInterval', type: 'code', owner: 'policies', occasions: ALL, codes: { values: ['year', 'half-year', 'quarter', 'month'] } },
  { key: 'term.transaction', type: 'code', owner: 'policies', occasions: ALL, codes: { values: ['issue', 'change', 'renewal'] } },
  { key: 'holder.zone', type: 'code', owner: 'parties', occasions: ALL, codes: { tariff: 'zone' } },
  { key: 'holder.tenureYears', type: 'integer', owner: 'policies', occasions: ALL },
  { key: 'holder.otherActivePolicies', type: 'integer', owner: 'policies', occasions: ALL },
  { key: 'holder.paymentMethod', type: 'code', owner: 'billing', occasions: ALL, codes: { values: ['invoice', 'autogiro'] } },
  { key: 'group.kind', type: 'code', owner: 'policies', occasions: ALL, codes: { values: ['litter', 'household'] } },
  { key: 'group.memberNo', type: 'integer', owner: 'policies', occasions: ALL },
  { key: 'sale.campaignCode', type: 'code', owner: 'sales', occasions: ALL, codes: { free: true } },
  { key: 'sale.channel', type: 'code', owner: 'sales', occasions: ALL, codes: { free: true } },
];

/** What the catalog needs to know of a price field; the shape of `PriceField` in `@petvold/common`. */
export interface FieldForCatalog {
  code: string;
  active: boolean;
  definition: { appliesTo: 'animal' | 'policy'; type: 'integer' | 'boolean' | 'code'; codes?: { code: string }[] };
}

/** The key a price field has in the catalog: `animal.field.<code>` or `policy.field.<code>`. */
export function fieldFactKey(f: Pick<FieldForCatalog, 'code' | 'definition'>): string {
  return `${f.definition.appliesTo}.field.${f.code}`;
}

/**
 * The whole catalog: the built-in facts, then the price fields by key. An
 * inactive field stays in the catalog, since stored prices and tariffs may read
 * it; it is only no longer asked for.
 */
export function factCatalog(fields: readonly FieldForCatalog[] = []): FactDefinition[] {
  const own = fields
    .map(
      (f): FactDefinition => ({
        key: fieldFactKey(f),
        type: f.definition.type,
        owner: f.definition.appliesTo === 'animal' ? 'animals' : 'policies',
        occasions: ALL,
        ...(f.definition.type === 'code' ? { codes: { values: (f.definition.codes ?? []).map((c) => c.code) } } : {}),
        field: true,
      }),
    )
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return [...BUILT_IN_FACTS, ...own];
}

/**
 * The facts a channel may give in `facts` on a price indication or an offer,
 * when Petvold does not know them (ADR 0045): the animal's for an animal not
 * registered, the policy's, the payment interval, the payment method for a
 * holder not known, and the channel. Petvold reads every other fact itself.
 */
const CHANNEL_FACTS = /^(animal\.(sex|neutered)|animal\.field\.[a-z0-9-]+|policy\.field\.[a-z0-9-]+|term\.paymentInterval|holder\.paymentMethod|sale\.channel)$/;
export const channelGives = (key: string): boolean => CHANNEL_FACTS.test(key);
