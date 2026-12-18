/**
 * The tariff (ADR 0030): what an insurance costs, as a pure function of a
 * versioned tariff and the facts about the animal, the choices and the place.
 *
 * No I/O, no framework, no text for users. All arithmetic is in integers: the
 * base premium is multiplied by the factors in basis points with BigInt and
 * rounded once, half up. Every step is in the breakdown, so a price can be
 * explained and recomputed like a claims decision (ADR 0018).
 */
import { createHash } from 'node:crypto';
import type { Facts, FactValue } from './conditions.ts';
import { applyTariffV2, isTariffV2, TariffV2Error, tariffV2Coverage, type TariffV2Content } from './tariff-v2.ts';
import { applyPriceTermsV2, isPriceTermsV2, PriceTermsV2Error, type PriceTermsV2Content } from './price-terms-v2.ts';

export type ISODate = string;

/** The calculation models a tariff version can have. */
export const TARIFF_MODELS = ['tariff.v1', 'tariff.v2'] as const;

/** The calculation models a price terms version can have (ADR 0030). */
export const PRICE_TERMS_MODELS = ['price-terms.v1', 'price-terms.v2'] as const;

/**
 * Price terms (ADR 0030): discounts applied after the base price from the
 * tariff. Each discount is in basis points of the base price (1 000 = 10 %).
 * Together they never exceed maxTotalDiscountBp, and the price never goes below
 * the tariff's minimum premium.
 */
export interface PriceTermsContent {
  market: string;
  currency: string;
  /** For a policy in a group (ADR 0007): from the fromMember:th animal in the group, e.g. 2 = the second and later. */
  groupDiscounts: { kind: 'litter' | 'household' | 'any'; fromMember: number; bp: BasisPoints }[];
  /** Campaign codes, valid for terms starting in [validFrom, validTo). newPoliciesOnly: not at renewal. */
  campaigns: { code: string; validFrom: ISODate; validTo?: ISODate; bp: BasisPoints; newPoliciesOnly: boolean }[];
  maxTotalDiscountBp: BasisPoints;
}

/** Basis points: 10 000 = a factor of 1.0. */
export type BasisPoints = number;

/** What a tariff author writes. Amounts in minor units of `currency`, for a year. */
export interface TariffContent {
  market: string;
  currency: string;
  /** The yearly base premium per species and annual limit. */
  basePremiums: { species: string; annualLimit: number; amount: number }[];
  /** Per species: the factor from an age in whole years on the term's first day. The highest fromYears not above the age applies. */
  ageBands: { species: string; fromYears: number; bp: BasisPoints }[];
  /** Breed code -> risk group. A breed that is missing or unknown gets defaultBreedGroup. */
  breedGroups: Record<string, string>;
  defaultBreedGroup: string;
  /** Risk group -> factor. */
  breedGroupFactors: Record<string, BasisPoints>;
  /** Deductible option code (from the product) -> factor. */
  deductibleFactors: Record<string, BasisPoints>;
  /** Postal code prefix -> zone. The longest matching prefix applies; none gives defaultZone. */
  zones: Record<string, string>;
  defaultZone: string;
  /** Zone -> factor. */
  zoneFactors: Record<string, BasisPoints>;
  /** The lowest yearly premium, before rounding. */
  minimumAnnual: number;
  /** The yearly premium is rounded half up to a multiple of this, e.g. 100 for whole kronor. */
  roundTo: number;
  /**
   * Life cover (ADR 0043): per species, the yearly premium as a share of the life
   * sum by the animal's age in whole years on the first day of cover. The highest
   * fromYears not above the age applies. Omitted: the tariff does not price life.
   */
  lifeRates?: { species: string; fromYears: number; bp: BasisPoints }[];
}

/** Which tariff version priced it, for the evidence. */
export interface TariffRef {
  series: string;
  version: number;
  checksum: string;
}

export interface PriceInput {
  market: string;
  species: string;
  /** Omitted: unknown breed. */
  breed?: string;
  birthDate: ISODate;
  /** The term's first day. */
  startDate: ISODate;
  /** The term's last day, exclusive. */
  endDate: ISODate;
  annualLimit: number;
  deductibleOption: string;
  /** The policyholder's postal code. Only the zone is kept (ADR 0030). Omitted: the default zone. */
  postalCode?: string;
  /** The zone itself, instead of a postal code, e.g. when a stored price is recomputed. */
  zone?: string;
  /** For price terms: the policy's group and its place in it, 1 = the first animal. */
  group?: { kind: 'litter' | 'household'; memberNo: number };
  /** For price terms: a campaign code the customer gave. */
  campaignCode?: string;
  /** For price terms: a new policy (issue), not a renewal or change. Default true. */
  newPolicy?: boolean;
  /** What the price is for, the fact term.transaction (ADR 0045). Omitted: issue, unless newPolicy is false. */
  transaction?: 'issue' | 'change' | 'renewal';
  /** Life cover (ADR 0043): the sum, and the day it ends if before endDate (exclusive). Omitted: no life cover. */
  life?: { sum: number; coverTo?: ISODate };
  /**
   * More facts from the catalog by key (ADR 0045), e.g. a price field
   * 'animal.field.usage'. Only tariff.v2 reads them. The facts this input
   * already gives, such as the age or the zone, cannot be given again here.
   */
  facts?: Facts;
}

export interface PriceStep {
  code:
    | 'base'
    | 'age'
    | 'breed-group'
    | 'deductible'
    | 'zone'
    | 'factor'
    | 'minimum'
    | 'rounding'
    | 'life'
    | 'group-discount'
    | 'campaign'
    | 'discount'
    | 'discount-cap'
    | 'amount-discount'
    | 'term';
  /** For a tariff.v2 factor (code 'factor'): the factor's own code. */
  factor?: string;
  /** For a price-terms.v2 rule (code 'discount' or 'amount-discount'): the rule's own code. */
  rule?: string;
  /** For a factor, its basis points; for an amount, minor units. */
  value: number;
  /** e.g. the age, the breed group or the zone the factor came from. */
  basis?: string | number;
  /** The amount after the step, in minor units. */
  amount: number;
}

export interface PriceResult {
  currency: string;
  /** The yearly base price from the tariff, before price terms. */
  basePremium: number;
  /** The yearly premium at these facts and choices, after price terms. */
  annualPremium: number;
  /** The premium for the term: the yearly premium per day of a year. */
  termPremium: number;
  breakdown: PriceStep[];
  /** What the price depended on, without the postal code: only its zone. */
  facts: {
    ageYears: number;
    /** tariff.v1 only. */
    breedGroup?: string;
    zone: string;
    termDays: number;
    yearDays: number;
    discountBp: number;
    /** price-terms.v2: the amounts a year taken off after the percentages, in minor units. */
    discountAmount?: number;
    life?: { sum: number; rateBp: number; days: number; annual: number };
    /** tariff.v2 and price-terms.v2 (ADR 0045): every catalog fact they read, null if it was not known. */
    used?: Record<string, FactValue | null>;
  };
  tariff?: TariffRef;
  /** The price terms version, if any applied. */
  priceTerms?: TariffRef;
  /** sha256 over the tariff reference and the facts; the same price gives the same hash. */
  inputHash: string;
}

export class PricingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PricingError';
  }
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Whole years from birth to the date. Pure. */
export function ageInYears(birthDate: ISODate, onDate: ISODate): number {
  const [by, bm, bd] = birthDate.split('-').map(Number) as [number, number, number];
  const [y, m, d] = onDate.split('-').map(Number) as [number, number, number];
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
}

const days = (from: ISODate, to: ISODate) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

function addYear(date: ISODate): ISODate {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() + 1);
  return d.toISOString().slice(0, 10);
}

/** Whole months from one date to another. Pure. */
export function monthsBetween(from: ISODate, to: ISODate): number {
  const [fy, fm, fd] = from.split('-').map(Number) as [number, number, number];
  const [y, m, d] = to.split('-').map(Number) as [number, number, number];
  return (y - fy) * 12 + (m - fm) - (d < fd ? 1 : 0);
}

/**
 * The catalog facts (ADR 0045) a price input gives, for tariff.v2: the animal,
 * the cover, the term's length, the zone, the group and the campaign code,
 * then the further facts the input has. The input's own facts win.
 */
export function inputFacts(input: PriceInput, ageYears: number, zone: string): Facts {
  const own: Record<string, FactValue> = {
    'animal.species': input.species,
    ...(input.breed ? { 'animal.breed': input.breed } : {}),
    'animal.ageYears': ageYears,
    'animal.ageMonths': monthsBetween(input.birthDate, input.startDate),
    'cover.annualLimit': input.annualLimit,
    'cover.deductible': input.deductibleOption,
    'cover.life': input.life !== undefined,
    'term.months': monthsBetween(input.startDate, input.endDate),
    'holder.zone': zone,
    ...(input.group ? { 'group.kind': input.group.kind, 'group.memberNo': input.group.memberNo } : {}),
    ...(input.campaignCode ? { 'sale.campaignCode': input.campaignCode.trim().toUpperCase() } : {}),
    ...(input.transaction ? { 'term.transaction': input.transaction } : input.newPolicy !== false ? { 'term.transaction': 'issue' } : {}),
  };
  for (const key of Object.keys(input.facts ?? {})) {
    if (key in own) throw new PricingError(`The fact ${key} comes from the price input and cannot be given again`);
  }
  return { ...input.facts, ...own };
}

/** a / b rounded half up, for non-negative integers. */
function divRound(a: bigint, b: bigint): bigint {
  return (a * 2n + b) / (b * 2n);
}

/** The zone for a postal code: the longest matching prefix, else the default. Pure. */
export function zoneFor(t: Pick<TariffContent, 'zones' | 'defaultZone'>, postalCode: string | undefined): string {
  const code = (postalCode ?? '').replace(/\s+/g, '').toUpperCase();
  let best: string | undefined;
  for (const prefix of Object.keys(t.zones)) {
    if (code.startsWith(prefix) && (!best || prefix.length > best.length)) best = prefix;
  }
  return best ? t.zones[best]! : t.defaultZone;
}

/**
 * The price for the facts with the tariff (ADR 0030). Throws PricingError when
 * the tariff has no price for them, e.g. an annual limit it does not cover.
 */
export function price(
  tariff: { content: TariffContent | TariffV2Content; ref?: TariffRef },
  input: PriceInput,
  priceTerms?: { content: PriceTermsContent | PriceTermsV2Content; ref?: TariffRef },
): PriceResult {
  const t = tariff.content;
  if (input.market !== t.market) throw new PricingError(`The tariff is for ${t.market}, not ${input.market}`);
  for (const d of [input.birthDate, input.startDate, input.endDate]) if (!DATE.test(d)) throw new PricingError('Dates are YYYY-MM-DD');
  if (input.endDate <= input.startDate) throw new PricingError('The term must end after it starts');
  const ageYears = ageInYears(input.birthDate, input.startDate);
  if (ageYears < 0) throw new PricingError('The animal is not born on the start date');

  // The base premium and the factors: tariff.v1's fixed ones or tariff.v2's tables.
  let baseAmount: number;
  let applied: { code: PriceStep['code']; factor?: string; bp: number; basis: string | number }[];
  let zone: string;
  let breedGroup: string | undefined;
  let used: Record<string, FactValue | null> | undefined;
  if (isTariffV2(t)) {
    zone = input.zone ?? zoneFor({ zones: t.zones.prefixes, defaultZone: t.zones.default }, input.postalCode);
    try {
      const out = applyTariffV2(t, inputFacts(input, ageYears, zone));
      baseAmount = out.base;
      applied = out.factors.map((f) => ({ code: 'factor', factor: f.code, bp: f.bp, basis: f.basis }));
      used = out.used;
    } catch (e) {
      if (e instanceof TariffV2Error) throw new PricingError(e.message);
      throw e;
    }
  } else {
    const base = t.basePremiums.find((b) => b.species === input.species && b.annualLimit === input.annualLimit);
    if (!base) throw new PricingError(`The tariff has no base premium for ${input.species} with annual limit ${input.annualLimit}`);
    const band = t.ageBands
      .filter((a) => a.species === input.species && a.fromYears <= ageYears)
      .sort((a, b) => b.fromYears - a.fromYears)[0];
    if (!band) throw new PricingError(`The tariff has no age band for a ${input.species} of ${ageYears} years`);
    breedGroup = (input.breed && t.breedGroups[input.breed]) || t.defaultBreedGroup;
    const breedBp = t.breedGroupFactors[breedGroup];
    if (breedBp === undefined) throw new PricingError(`The tariff has no factor for breed group ${breedGroup}`);
    const deductibleBp = t.deductibleFactors[input.deductibleOption];
    if (deductibleBp === undefined) throw new PricingError(`The tariff has no factor for deductible ${input.deductibleOption}`);
    zone = input.zone ?? zoneFor(t, input.postalCode);
    const zoneBp = t.zoneFactors[zone];
    if (zoneBp === undefined) throw new PricingError(`The tariff has no factor for zone ${zone}`);
    baseAmount = base.amount;
    applied = [
      { code: 'age', bp: band.bp, basis: ageYears },
      { code: 'breed-group', bp: breedBp, basis: breedGroup },
      { code: 'deductible', bp: deductibleBp, basis: input.deductibleOption },
      { code: 'zone', bp: zoneBp, basis: zone },
    ];
  }

  const breakdown: PriceStep[] = [{ code: 'base', value: baseAmount, amount: baseAmount }];
  let numerator = BigInt(baseAmount);
  let denominator = 1n;
  for (const f of applied) {
    numerator *= BigInt(f.bp);
    denominator *= 10_000n;
    breakdown.push({ code: f.code, ...(f.factor ? { factor: f.factor } : {}), value: f.bp, basis: f.basis, amount: Number(divRound(numerator, denominator)) });
  }
  let annual = Number(divRound(numerator, denominator));
  if (annual < t.minimumAnnual) {
    annual = t.minimumAnnual;
    breakdown.push({ code: 'minimum', value: t.minimumAnnual, amount: annual });
  }
  const rounded = Number(divRound(BigInt(annual), BigInt(t.roundTo))) * t.roundTo;
  if (rounded !== annual) breakdown.push({ code: 'rounding', value: t.roundTo, amount: rounded });
  annual = rounded;
  const vetAnnual = annual;

  // Life cover (ADR 0043): its yearly premium is added before the price terms, so a discount covers the whole premium.
  let lifeAnnual = 0;
  let lifeRateBp = 0;
  if (input.life) {
    const l = input.life;
    if (!Number.isSafeInteger(l.sum) || l.sum <= 0) throw new PricingError('The life sum must be a positive whole number of minor units');
    if (l.coverTo !== undefined && (!DATE.test(l.coverTo) || l.coverTo <= input.startDate || l.coverTo > input.endDate)) throw new PricingError('The life cover must end within the term');
    const rate = (t.lifeRates ?? []).filter((r) => r.species === input.species && r.fromYears <= ageYears).sort((a, b) => b.fromYears - a.fromYears)[0];
    if (!rate) throw new PricingError(`The tariff has no life rate for a ${input.species} of ${ageYears} years`);
    lifeRateBp = rate.bp;
    // The life rate reads species and age, so a tariff.v2 price keeps them with the facts it read.
    if (used) Object.assign(used, { 'animal.species': input.species, 'animal.ageYears': ageYears });
    lifeAnnual = Number(divRound(divRound(BigInt(l.sum) * BigInt(rate.bp), 10_000n), BigInt(t.roundTo))) * t.roundTo;
    annual = vetAnnual + lifeAnnual;
    breakdown.push({ code: 'life', value: rate.bp, basis: l.sum, amount: annual });
  }
  const basePremium = annual;

  // Price terms after the base price (ADR 0030), as rules for price-terms.v2 (ADR 0045).
  let discountBp = 0;
  let discountAmount = 0;
  const tariffUsed = used;
  if (priceTerms && isPriceTermsV2(priceTerms.content)) {
    const pt = priceTerms.content;
    if (pt.market !== t.market || pt.currency !== t.currency) throw new PricingError('The price terms are for another market or currency than the tariff');
    let out;
    try {
      out = applyPriceTermsV2(pt, inputFacts(input, ageYears, zone), input.startDate, basePremium);
    } catch (e) {
      if (e instanceof PriceTermsV2Error) throw new PricingError(e.message);
      throw e;
    }
    used = { ...out.used, ...used };
    const after = (bp: number) => Number(divRound(BigInt(basePremium) * BigInt(10_000 - Math.min(bp, 10_000)), 10_000n));
    for (const r of out.applied) {
      if (!('bp' in r.effect)) continue;
      discountBp += r.effect.bp;
      breakdown.push({ code: 'discount', rule: r.code, value: r.effect.bp, amount: after(discountBp) });
    }
    if (discountBp > pt.maxTotalDiscountBp) {
      discountBp = pt.maxTotalDiscountBp;
      breakdown.push({ code: 'discount-cap', value: discountBp, amount: after(discountBp) });
    }
    let left = after(discountBp);
    for (const r of out.applied) {
      if (!('amount' in r.effect)) continue;
      const taken = Math.min(r.effect.amount, left);
      discountAmount += taken;
      left -= taken;
      breakdown.push({ code: 'amount-discount', rule: r.code, value: r.effect.amount, amount: left });
    }
    if (discountBp > 0 || discountAmount > 0) {
      annual = left;
      if (annual < t.minimumAnnual) {
        annual = t.minimumAnnual;
        breakdown.push({ code: 'minimum', value: t.minimumAnnual, amount: annual });
      }
      const again = Number(divRound(BigInt(annual), BigInt(t.roundTo))) * t.roundTo;
      if (again !== annual) breakdown.push({ code: 'rounding', value: t.roundTo, amount: again });
      annual = Math.max(again, t.minimumAnnual);
    }
  } else if (priceTerms) {
    const pt = priceTerms.content as PriceTermsContent;
    if (pt.market !== t.market || pt.currency !== t.currency) throw new PricingError('The price terms are for another market or currency than the tariff');
    const found: { code: PriceStep['code']; bp: number; basis: string }[] = [];
    if (input.group) {
      const g = pt.groupDiscounts
        .filter((d) => (d.kind === 'any' || d.kind === input.group!.kind) && input.group!.memberNo >= d.fromMember)
        .sort((a, b) => b.bp - a.bp)[0];
      if (g) found.push({ code: 'group-discount', bp: g.bp, basis: `${input.group.kind} #${input.group.memberNo}` });
    }
    if (input.campaignCode) {
      const code = input.campaignCode.trim().toUpperCase();
      const c = pt.campaigns.find(
        (x) => x.code === code && x.validFrom <= input.startDate && (!x.validTo || input.startDate < x.validTo) && (!x.newPoliciesOnly || input.newPolicy !== false),
      );
      if (!c) throw new PricingError(`The campaign code ${code} is not valid for this policy on ${input.startDate}`);
      found.push({ code: 'campaign', bp: c.bp, basis: c.code });
    }
    for (const f of found) {
      discountBp += f.bp;
      breakdown.push({ code: f.code, value: f.bp, basis: f.basis, amount: Number(divRound(BigInt(basePremium) * BigInt(10_000 - Math.min(discountBp, 10_000)), 10_000n)) });
    }
    if (discountBp > pt.maxTotalDiscountBp) {
      discountBp = pt.maxTotalDiscountBp;
      breakdown.push({ code: 'discount-cap', value: discountBp, amount: Number(divRound(BigInt(basePremium) * BigInt(10_000 - discountBp), 10_000n)) });
    }
    if (discountBp > 0) {
      annual = Number(divRound(BigInt(basePremium) * BigInt(10_000 - discountBp), 10_000n));
      if (annual < t.minimumAnnual) {
        annual = t.minimumAnnual;
        breakdown.push({ code: 'minimum', value: t.minimumAnnual, amount: annual });
      }
      const again = Number(divRound(BigInt(annual), BigInt(t.roundTo))) * t.roundTo;
      if (again !== annual) breakdown.push({ code: 'rounding', value: t.roundTo, amount: again });
      annual = Math.max(again, t.minimumAnnual);
    }
  }

  const termDays = days(input.startDate, input.endDate);
  const yearDays = days(input.startDate, addYear(input.startDate));
  // Life cover that ends during the term is charged for its own days: its share of the yearly premium after the price terms.
  const lifeDays = input.life ? days(input.startDate, input.life.coverTo ?? input.endDate) : 0;
  const lifeShare = lifeAnnual > 0 ? Number(divRound(BigInt(annual) * BigInt(lifeAnnual), BigInt(basePremium))) : 0;
  const termPremium =
    lifeDays === termDays || lifeAnnual === 0
      ? Number(divRound(BigInt(annual) * BigInt(termDays), BigInt(yearDays)))
      : Number(divRound(BigInt(annual - lifeShare) * BigInt(termDays), BigInt(yearDays))) + Number(divRound(BigInt(lifeShare) * BigInt(lifeDays), BigInt(yearDays)));
  breakdown.push({ code: 'term', value: termDays, basis: yearDays, amount: termPremium });

  const facts = {
    ageYears,
    ...(breedGroup !== undefined ? { breedGroup } : {}),
    zone,
    termDays,
    yearDays,
    discountBp,
    ...(discountAmount ? { discountAmount } : {}),
    ...(input.life ? { life: { sum: input.life.sum, rateBp: lifeRateBp, days: lifeDays, annual: lifeAnnual } } : {}),
    ...(used ? { used } : {}),
  };
  // tariff.v1 hashes the choices it read besides the facts; tariff.v2 has them in `used`.
  const hashed = {
    tariff: tariff.ref ?? null,
    priceTerms: priceTerms?.ref ?? null,
    market: input.market,
    ...(tariffUsed ? {} : { species: input.species, annualLimit: input.annualLimit, deductibleOption: input.deductibleOption }),
    facts,
  };
  return {
    currency: t.currency,
    basePremium,
    annualPremium: annual,
    termPremium,
    breakdown,
    facts,
    ...(tariff.ref ? { tariff: tariff.ref } : {}),
    ...(priceTerms?.ref ? { priceTerms: priceTerms.ref } : {}),
    inputHash: createHash('sha256').update(canonicalJson(hashed)).digest('hex'),
  };
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** What is wrong with a tariff, if anything. Empty: valid. Pure. */
export function validateTariff(c: TariffContent): string[] {
  const errors: string[] = [];
  const fail = (m: string) => errors.push(m);
  const amount = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0;
  const bp = (n: unknown) => Number.isSafeInteger(n) && (n as number) > 0 && (n as number) <= 1_000_000;
  if (!c || typeof c !== 'object') return ['The tariff must be an object'];
  if (!/^[A-Z]{2}$/.test(c.market ?? '')) fail(`Invalid market '${c.market}'`);
  if (!/^[A-Z]{3}$/.test(c.currency ?? '')) fail(`Invalid currency '${c.currency}'`);
  if (!Array.isArray(c.basePremiums) || c.basePremiums.length === 0) fail('At least one base premium is required');
  const seen = new Set<string>();
  for (const b of c.basePremiums ?? []) {
    if (!b.species || !amount(b.annualLimit) || !amount(b.amount)) fail('A base premium needs species, annualLimit and amount');
    const key = `${b.species}:${b.annualLimit}`;
    if (seen.has(key)) fail(`The base premium for ${b.species} and ${b.annualLimit} is listed twice`);
    seen.add(key);
  }
  for (const species of new Set((c.basePremiums ?? []).map((b) => b.species))) {
    if (!(c.ageBands ?? []).some((a) => a.species === species && a.fromYears === 0)) fail(`The age bands for ${species} must start at 0 years`);
  }
  for (const a of c.ageBands ?? []) if (!Number.isSafeInteger(a.fromYears) || a.fromYears < 0 || !bp(a.bp)) fail('An age band needs fromYears and a factor');
  const factors = (name: string, map: Record<string, number> | undefined) => {
    if (!map || typeof map !== 'object' || Object.keys(map).length === 0) fail(`${name} needs at least one factor`);
    for (const [k, v] of Object.entries(map ?? {})) if (!bp(v)) fail(`${name}: the factor for '${k}' must be 1-1 000 000 basis points`);
  };
  factors('breedGroupFactors', c.breedGroupFactors);
  factors('deductibleFactors', c.deductibleFactors);
  factors('zoneFactors', c.zoneFactors);
  if (c.breedGroupFactors?.[c.defaultBreedGroup] === undefined) fail('defaultBreedGroup must have a factor');
  for (const [breed, g] of Object.entries(c.breedGroups ?? {})) if (c.breedGroupFactors?.[g] === undefined) fail(`The breed ${breed} has a group without a factor: ${g}`);
  if (c.zoneFactors?.[c.defaultZone] === undefined) fail('defaultZone must have a factor');
  for (const [prefix, z] of Object.entries(c.zones ?? {})) {
    if (!/^[0-9A-Z]{1,10}$/.test(prefix)) fail(`Invalid postal code prefix '${prefix}'`);
    if (c.zoneFactors?.[z] === undefined) fail(`The prefix ${prefix} has a zone without a factor: ${z}`);
  }
  if (!amount(c.minimumAnnual)) fail('minimumAnnual must be a non-negative integer');
  if (!Number.isSafeInteger(c.roundTo) || c.roundTo < 1) fail('roundTo must be a positive integer');
  if (c.lifeRates !== undefined) {
    if (!Array.isArray(c.lifeRates)) fail('lifeRates must be a list');
    for (const r of c.lifeRates ?? []) if (!r.species || !Number.isSafeInteger(r.fromYears) || r.fromYears < 0 || !bp(r.bp)) fail('A life rate needs species, fromYears and a share in basis points');
    for (const species of new Set((c.lifeRates ?? []).map((r) => r.species))) {
      if (!(c.lifeRates ?? []).some((r) => r.species === species && r.fromYears === 0)) fail(`The life rates for ${species} must start at 0 years`);
    }
  }
  const known = new Set([
    'market', 'currency', 'basePremiums', 'ageBands', 'breedGroups', 'defaultBreedGroup', 'breedGroupFactors',
    'deductibleFactors', 'zones', 'defaultZone', 'zoneFactors', 'minimumAnnual', 'roundTo', 'lifeRates',
  ]);
  for (const k of Object.keys(c)) if (!known.has(k)) fail(`Unknown field '${k}' in the tariff`);
  return errors;
}

/**
 * What the tariff cannot price for a product: a species, an annual limit or a
 * deductible option the product offers but the tariff lacks, or another market
 * or currency. Empty: the tariff covers the product. Pure.
 */
export function tariffCoverage(
  t: TariffContent | TariffV2Content,
  product: { market: string; currency: string; species: string[]; annualLimits: number[]; deductibleOptions: string[]; life?: boolean },
): string[] {
  const out: string[] = [];
  if (t.market !== product.market) out.push(`The tariff is for ${t.market}, the product for ${product.market}`);
  if (t.currency !== product.currency) out.push(`The tariff is in ${t.currency}, the product in ${product.currency}`);
  if (isTariffV2(t)) return [...out, ...tariffV2Coverage(t, product)];
  for (const species of product.species) {
    for (const limit of product.annualLimits) {
      if (!t.basePremiums.some((b) => b.species === species && b.annualLimit === limit)) out.push(`No base premium for ${species} with annual limit ${limit}`);
    }
    if (!t.ageBands.some((a) => a.species === species && a.fromYears === 0)) out.push(`No age bands for ${species}`);
    if (product.life && !(t.lifeRates ?? []).some((r) => r.species === species && r.fromYears === 0)) out.push(`No life rates for ${species}`);
  }
  for (const d of product.deductibleOptions) if (t.deductibleFactors[d] === undefined) out.push(`No factor for deductible ${d}`);
  return out;
}

/** What is wrong with price terms, if anything. Empty: valid. Pure. */
export function validatePriceTerms(c: PriceTermsContent): string[] {
  const errors: string[] = [];
  const fail = (m: string) => errors.push(m);
  const bp = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0 && (n as number) <= 10_000;
  if (!c || typeof c !== 'object') return ['The price terms must be an object'];
  if (!/^[A-Z]{2}$/.test(c.market ?? '')) fail(`Invalid market '${c.market}'`);
  if (!/^[A-Z]{3}$/.test(c.currency ?? '')) fail(`Invalid currency '${c.currency}'`);
  if (!Array.isArray(c.groupDiscounts)) fail('groupDiscounts must be a list');
  for (const g of c.groupDiscounts ?? []) {
    if (!['litter', 'household', 'any'].includes(g.kind)) fail(`Unknown group kind '${g.kind}'`);
    if (!Number.isSafeInteger(g.fromMember) || g.fromMember < 1) fail('fromMember must be 1 or more');
    if (!bp(g.bp)) fail('A group discount must be 0-10 000 basis points');
  }
  if (!Array.isArray(c.campaigns)) fail('campaigns must be a list');
  const codes = new Set<string>();
  for (const k of c.campaigns ?? []) {
    if (!/^[A-Z0-9][A-Z0-9-]{1,31}$/.test(k.code ?? '')) fail(`Invalid campaign code '${k.code}': capital letters, digits and hyphens`);
    if (codes.has(k.code)) fail(`The campaign code ${k.code} is listed twice`);
    codes.add(k.code);
    if (!DATE.test(k.validFrom ?? '') || (k.validTo !== undefined && (!DATE.test(k.validTo) || k.validTo <= k.validFrom))) fail(`The campaign ${k.code} needs validFrom, and validTo after it`);
    if (!bp(k.bp)) fail(`The campaign ${k.code} must be 0-10 000 basis points`);
    if (typeof k.newPoliciesOnly !== 'boolean') fail(`The campaign ${k.code} needs newPoliciesOnly`);
  }
  if (!bp(c.maxTotalDiscountBp)) fail('maxTotalDiscountBp must be 0-10 000 basis points');
  const known = new Set(['market', 'currency', 'groupDiscounts', 'campaigns', 'maxTotalDiscountBp']);
  for (const k of Object.keys(c)) if (!known.has(k)) fail(`Unknown field '${k}' in the price terms`);
  return errors;
}
export * from './facts.ts';
export * from './conditions.ts';
export * from './tariff-v2.ts';
export * from './price-terms-v2.ts';
export * from './priced-facts.ts';
export * from './simulate.ts';
