/**
 * The price terms model price-terms.v2 (ADR 0045, point 3): discounts as
 * rules. A rule has a condition on facts from the catalog, a period for the
 * terms it applies to, and an effect: a percentage of the base price in basis
 * points, or an amount a year in minor units. In an exclusive group only the
 * rule that gives the most applies.
 *
 * The arithmetic lives in `price`: this file finds the rules that apply, and
 * which facts it read to find them. Price terms only lower a price; a
 * surcharge belongs in the tariff.
 *
 * Pure: no I/O and no text for users. Labels are the insurer's data.
 */
import { conditionFacts, conditionProblems, holds, type Condition, type FactValue, type Facts } from './conditions.ts';
import { factCatalog, type FactDefinition } from './facts.ts';
import type { BasisPoints, ISODate, PriceTermsContent } from './index.ts';
import type { Labels } from './tariff-v2.ts';

/** A discount rule (ADR 0045). */
export interface PriceRule {
  code: string;
  labels?: Labels;
  /** For terms starting on or after this day. Omitted: from the start. */
  validFrom?: ISODate;
  /** For terms starting before this day. Omitted: no end. */
  validTo?: ISODate;
  /** The rule applies only when this holds. Omitted: always. */
  when?: Condition;
  /** A percentage of the base price, or an amount a year in minor units. */
  effect: { bp: BasisPoints } | { amount: number };
  /** Of the rules in the same group that apply, only the one that gives the most. */
  exclusive?: string;
}

/** What a price-terms.v2 author writes. */
export interface PriceTermsV2Content {
  market: string;
  currency: string;
  /** In order: the order of the steps in the breakdown. */
  rules: PriceRule[];
  /** The most the percentages together give; the amounts come after. */
  maxTotalDiscountBp: BasisPoints;
}

/** Whether price terms content is price-terms.v2's: it has rules, which price-terms.v1 never has. */
export const isPriceTermsV2 = (c: PriceTermsContent | PriceTermsV2Content): c is PriceTermsV2Content => Array.isArray((c as PriceTermsV2Content).rules);

export class PriceTermsV2Error extends Error {}

export interface PriceTermsV2Outcome {
  /** The rules that apply, in the order of the list, after the exclusive groups. */
  applied: { code: string; effect: PriceRule['effect'] }[];
  /** Every catalog fact a rule read, null if it was not known. */
  used: Record<string, FactValue | null>;
}

/** What a rule gives a year on the base price, to compare rules in a group. */
const worth = (r: PriceRule, basePremium: number) => ('bp' in r.effect ? Math.floor((basePremium * r.effect.bp) / 10_000) : r.effect.amount);

/**
 * The rules that apply to a term starting on `startDate`, with the facts. A
 * campaign code that no rule which holds asks for is refused, as with
 * price-terms.v1: the customer must not believe a code gave a discount.
 */
export function applyPriceTermsV2(t: PriceTermsV2Content, facts: Facts, startDate: ISODate, basePremium: number): PriceTermsV2Outcome {
  const used: Record<string, FactValue | null> = {};
  const read = (key: string): FactValue | undefined => {
    const v = facts[key];
    used[key] = v ?? null;
    return v;
  };
  const held = t.rules.filter((r) => (!r.validFrom || r.validFrom <= startDate) && (!r.validTo || startDate < r.validTo) && (!r.when || holds(r.when, read)));
  const code = facts['sale.campaignCode'];
  if (code !== undefined && !held.some((r) => r.when && conditionFacts(r.when).includes('sale.campaignCode'))) {
    throw new PriceTermsV2Error(`The campaign code ${String(code)} is not valid for this policy on ${startDate}`);
  }
  const best = new Map<string, PriceRule>();
  for (const r of held) {
    if (!r.exclusive) continue;
    const b = best.get(r.exclusive);
    if (!b || worth(r, basePremium) > worth(b, basePremium)) best.set(r.exclusive, r);
  }
  const applied = held.filter((r) => !r.exclusive || best.get(r.exclusive) === r).map((r) => ({ code: r.code, effect: r.effect }));
  return { applied, used };
}

const CODE = /^[a-z][a-z0-9-]{0,63}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * What is wrong with price-terms.v2, if anything. Empty: valid. Every fact in
 * a condition must be in the catalog, given with the insurer's price fields.
 * Pure.
 */
export function validatePriceTermsV2(c: PriceTermsV2Content, catalog: readonly FactDefinition[] = factCatalog()): string[] {
  const errors: string[] = [];
  const fail = (m: string) => errors.push(m);
  if (!c || typeof c !== 'object') return ['The price terms must be an object'];
  if (!/^[A-Z]{2}$/.test(c.market ?? '')) fail(`Invalid market '${c.market}'`);
  if (!/^[A-Z]{3}$/.test(c.currency ?? '')) fail(`Invalid currency '${c.currency}'`);
  const bp = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0 && (n as number) <= 10_000;
  const facts = new Map(catalog.map((d) => [d.key, d]));
  if (!Array.isArray(c.rules)) fail('rules must be a list');
  const codes = new Set<string>();
  for (const r of c.rules ?? []) {
    if (!r || typeof r !== 'object' || !CODE.test(r.code ?? '')) {
      fail(`Invalid rule code '${r?.code}': small letters, digits and hyphens`);
      continue;
    }
    const where = `The rule ${r.code}`;
    if (codes.has(r.code)) fail(`${where} is listed twice`);
    codes.add(r.code);
    for (const k of Object.keys(r)) if (!['code', 'labels', 'validFrom', 'validTo', 'when', 'effect', 'exclusive'].includes(k)) fail(`Unknown field '${k}' in ${where.toLowerCase()}`);
    if (r.labels !== undefined && (typeof r.labels !== 'object' || r.labels === null || Object.entries(r.labels).some(([k, v]) => !/^[a-z]{2}$/.test(k) || typeof v !== 'string' || !v))) {
      fail(`${where}: labels are text per language code, e.g. sv`);
    }
    if (r.validFrom !== undefined && !DATE.test(r.validFrom)) fail(`${where}: validFrom must be a date`);
    if (r.validTo !== undefined && (!DATE.test(r.validTo) || (r.validFrom !== undefined && r.validTo <= r.validFrom))) fail(`${where}: validTo must be a date after validFrom`);
    if (r.when !== undefined) for (const p of conditionProblems(r.when, facts)) fail(`${where}: ${p}`);
    const e = r.effect as Record<string, unknown> | undefined;
    if (!e || typeof e !== 'object' || Object.keys(e).length !== 1) fail(`${where}: the effect is either bp or amount`);
    else if ('bp' in e) {
      if (!bp(e.bp)) fail(`${where}: the effect must be 0-10 000 basis points`);
    } else if ('amount' in e) {
      if (!Number.isSafeInteger(e.amount) || (e.amount as number) < 1) fail(`${where}: the amount must be a positive whole number of minor units`);
    } else fail(`${where}: the effect is either bp or amount`);
    if (r.exclusive !== undefined && !CODE.test(r.exclusive)) fail(`${where}: the exclusive group is small letters, digits and hyphens`);
  }
  if (!Number.isSafeInteger(c.maxTotalDiscountBp) || c.maxTotalDiscountBp < 0 || c.maxTotalDiscountBp > 10_000) fail('maxTotalDiscountBp must be 0-10 000 basis points');
  for (const k of Object.keys(c)) if (!['market', 'currency', 'rules', 'maxTotalDiscountBp'].includes(k)) fail(`Unknown field '${k}' in the price terms`);
  return [...new Set(errors)];
}

/**
 * The price-terms.v2 that gives the same price as the price-terms.v1 (ADR
 * 0045): the group discounts as rules in the exclusive group `group`, so the
 * best applies, and each campaign as a rule on its code, for new policies
 * only when it was. Labels are left out: they are the insurer's text. Pure.
 */
export function priceTermsV2From(v1: PriceTermsContent): PriceTermsV2Content {
  return {
    market: v1.market,
    currency: v1.currency,
    rules: [
      ...v1.groupDiscounts.map(
        (g): PriceRule => ({
          code: `group-${g.kind}-${g.fromMember}`,
          when:
            g.kind === 'any'
              ? { fact: 'group.memberNo', op: 'gte', value: g.fromMember }
              : { all: [{ fact: 'group.kind', op: 'eq', value: g.kind }, { fact: 'group.memberNo', op: 'gte', value: g.fromMember }] },
          effect: { bp: g.bp },
          exclusive: 'group',
        }),
      ),
      ...v1.campaigns.map(
        (k): PriceRule => ({
          code: `campaign-${k.code.toLowerCase()}`,
          validFrom: k.validFrom,
          ...(k.validTo ? { validTo: k.validTo } : {}),
          when: k.newPoliciesOnly
            ? { all: [{ fact: 'sale.campaignCode', op: 'eq', value: k.code }, { fact: 'term.transaction', op: 'eq', value: 'issue' }] }
            : { fact: 'sale.campaignCode', op: 'eq', value: k.code },
          effect: { bp: k.bp },
        }),
      ),
    ],
    maxTotalDiscountBp: v1.maxTotalDiscountBp,
  };
}
