/**
 * The tariff model tariff.v2 (ADR 0045, point 2): the base premium as a table
 * over one or two facts, and a list of factors as tables over facts from the
 * catalog, each with an optional condition. A fact can be grouped first, e.g.
 * breed to risk group, and the group is then a derived fact other factors read.
 *
 * The arithmetic is tariff.v1's and lives in `price`: this file finds the base
 * premium and the factors that apply, and which facts it read to get them.
 *
 * Pure: no I/O and no text for users. Labels are the insurer's data.
 */
import { conditionProblems, holds, valueProblem, type CodesOf, type Condition, type FactValue, type Facts } from './conditions.ts';
import { factCatalog, type FactDefinition } from './facts.ts';
import type { BasisPoints, TariffContent } from './index.ts';

/** Text per language, e.g. { "sv": "Kastrerad", "en": "Neutered" }. */
export type Labels = Record<string, string>;

/**
 * A fact grouped into codes, read as `derived.<code>`. map: a value to a code,
 * with a default for a value that is missing or not listed. bands: a whole
 * number to a code, where the highest `from` not above the value applies.
 */
export type DerivedFact =
  | { code: string; kind: 'map'; fact: string; values: Record<string, string>; default?: string }
  | { code: string; kind: 'bands'; fact: string; bands: { from: number; value: string }[] };

interface FactorCommon {
  code: string;
  labels?: Labels;
  /** The factor applies only when this holds. Omitted: always. */
  when?: Condition;
  /** The factor for a value that is missing or not in the table. Omitted: such a value cannot be priced. */
  default?: BasisPoints;
}

/**
 * A factor (ADR 0045). bands: a whole number, the highest `from` not above it.
 * map: a code, yes/no or whole number, written as text ('true', 'false', '3').
 * grid: two facts, the first value then the second.
 */
export type TariffFactor =
  | (FactorCommon & { kind: 'bands'; fact: string; bands: { from: number; bp: BasisPoints }[] })
  | (FactorCommon & { kind: 'map'; fact: string; values: Record<string, BasisPoints> })
  | (FactorCommon & { kind: 'grid'; facts: [string, string]; values: Record<string, Record<string, BasisPoints>> });

/** What a tariff.v2 author writes. Amounts in minor units of `currency`, for a year. */
export interface TariffV2Content {
  market: string;
  currency: string;
  /** The yearly base premium: a row per combination of the facts' values. */
  base: { facts: string[]; rows: { values: FactValue[]; amount: number }[] };
  /** Postal code prefix to zone, the longest matching prefix, else the default: the fact holder.zone. Only the zone is kept. */
  zones: { prefixes: Record<string, string>; default: string };
  /** Groupings, in order: one may read those before it. */
  derived?: DerivedFact[];
  /** Applied in order, each as a step in the breakdown. */
  factors: TariffFactor[];
  /** The lowest yearly premium, before rounding. */
  minimumAnnual: number;
  /** The yearly premium is rounded half up to a multiple of this. */
  roundTo: number;
  /** Life cover (ADR 0043), as in tariff.v1. */
  lifeRates?: { species: string; fromYears: number; bp: BasisPoints }[];
}

/** Whether tariff content is tariff.v2's: it has factors, which tariff.v1 never has. */
export const isTariffV2 = (c: TariffContent | TariffV2Content): c is TariffV2Content => Array.isArray((c as TariffV2Content).factors);

/** The prefix a derived fact's key has. */
export const DERIVED = 'derived.';

/** A table key for a value: yes/no and whole numbers as text. */
const keyOf = (v: FactValue) => String(v);

export class TariffV2Error extends Error {}

/** What the tariff gave for the facts: the base premium and the factors that apply. */
export interface TariffV2Outcome {
  base: number;
  factors: { code: string; bp: BasisPoints; basis: string | number }[];
  /** Every catalog fact the tariff read, null if it was not known. */
  used: Record<string, FactValue | null>;
}

/**
 * The base premium and the factors for the facts. Throws TariffV2Error when the
 * tariff has no price for them. Only facts actually read are in `used`, so the
 * same `used` gives the same outcome.
 */
export function applyTariffV2(t: TariffV2Content, facts: Facts): TariffV2Outcome {
  const used: Record<string, FactValue | null> = {};
  const derived = new Map<string, FactValue | undefined>();
  const read = (key: string): FactValue | undefined => {
    if (key.startsWith(DERIVED)) {
      if (!derived.has(key)) derived.set(key, derive(key.slice(DERIVED.length)));
      return derived.get(key);
    }
    const v = facts[key];
    used[key] = v ?? null;
    return v;
  };
  const derive = (code: string): FactValue | undefined => {
    const d = (t.derived ?? []).find((x) => x.code === code);
    if (!d) return undefined;
    const v = read(d.fact);
    if (d.kind === 'map') return (v !== undefined ? d.values[keyOf(v)] : undefined) ?? d.default;
    if (typeof v !== 'number') return undefined;
    return d.bands.filter((b) => b.from <= v).sort((a, b) => b.from - a.from)[0]?.value;
  };

  const values = t.base.facts.map(read);
  const row = t.base.rows.find((r) => r.values.every((v, i) => v === values[i]));
  if (!row) {
    const shown = t.base.facts.map((f, i) => `${f} = ${values[i] ?? 'unknown'}`).join(', ');
    throw new TariffV2Error(`The tariff has no base premium for ${shown}`);
  }

  const factors: TariffV2Outcome['factors'] = [];
  for (const f of t.factors) {
    if (f.when && !holds(f.when, read)) continue;
    let bp: number | undefined;
    let basis: string | number;
    if (f.kind === 'grid') {
      const [a, b] = f.facts.map(read);
      bp = a !== undefined && b !== undefined ? f.values[keyOf(a)]?.[keyOf(b)] : undefined;
      basis = `${a ?? 'unknown'} × ${b ?? 'unknown'}`;
    } else {
      const v = read(f.fact);
      basis = v === undefined ? 'unknown' : typeof v === 'number' ? v : keyOf(v);
      if (v !== undefined) {
        bp =
          f.kind === 'map'
            ? f.values[keyOf(v)]
            : typeof v === 'number'
              ? f.bands.filter((x) => x.from <= v).sort((x, y) => y.from - x.from)[0]?.bp
              : undefined;
      }
    }
    bp ??= f.default;
    if (bp === undefined) throw new TariffV2Error(`The tariff has no factor ${f.code} for ${basis}`);
    factors.push({ code: f.code, bp, basis });
  }
  return { base: row.amount, factors, used };
}

const CODE = /^[a-z][a-z0-9-]{0,63}$/;
const known = (o: object, keys: string[], where: string, fail: (m: string) => void) => {
  for (const k of Object.keys(o)) if (!keys.includes(k)) fail(`Unknown field '${k}' in ${where}`);
};

/**
 * What is wrong with a tariff.v2, if anything. Empty: valid. Every fact must be
 * in the catalog, given with the insurer's price fields; a table's keys and a
 * condition's values must fit the fact. Pure.
 */
export function validateTariffV2(c: TariffV2Content, catalog: readonly FactDefinition[] = factCatalog()): string[] {
  const errors: string[] = [];
  const fail = (m: string) => errors.push(m);
  if (!c || typeof c !== 'object') return ['The tariff must be an object'];
  if (!/^[A-Z]{2}$/.test(c.market ?? '')) fail(`Invalid market '${c.market}'`);
  if (!/^[A-Z]{3}$/.test(c.currency ?? '')) fail(`Invalid currency '${c.currency}'`);
  const amount = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0;
  const bp = (n: unknown) => Number.isSafeInteger(n) && (n as number) > 0 && (n as number) <= 1_000_000;

  // The zones first: they are the codes of holder.zone.
  const zones = c.zones;
  const zoneCodes = new Set<string>();
  if (!zones || typeof zones !== 'object' || typeof zones.prefixes !== 'object' || zones.prefixes === null || typeof zones.default !== 'string' || !zones.default) {
    fail('zones needs prefixes and a default zone');
  } else {
    known(zones, ['prefixes', 'default'], 'zones', fail);
    zoneCodes.add(zones.default);
    for (const [prefix, z] of Object.entries(zones.prefixes)) {
      if (!/^[0-9A-Z]{1,10}$/.test(prefix)) fail(`Invalid postal code prefix '${prefix}'`);
      if (typeof z !== 'string' || !z) fail(`The prefix ${prefix} needs a zone`);
      else zoneCodes.add(z);
    }
  }

  const facts = new Map(catalog.map((d) => [d.key, d]));
  const derivedCodes = new Map<string, string[]>();
  const codesOf: CodesOf = (def) =>
    def.key === 'holder.zone' ? [...zoneCodes] : def.key.startsWith(DERIVED) ? derivedCodes.get(def.key) : def.codes && 'values' in def.codes ? def.codes.values : undefined;
  const fact = (key: unknown, where: string): FactDefinition | undefined => {
    const d = typeof key === 'string' ? facts.get(key) : undefined;
    if (!d) fail(`${where}: The fact '${String(key)}' is not in the catalog`);
    return d;
  };

  // Derived facts, in order, so one can only read those before it.
  const seenDerived = new Set<string>();
  for (const d of c.derived ?? []) {
    const where = `The derived fact ${d?.code}`;
    if (!d || typeof d !== 'object' || !CODE.test(d.code ?? '')) {
      fail(`Invalid derived fact code '${d?.code}': small letters, digits and hyphens`);
      continue;
    }
    if (seenDerived.has(d.code)) fail(`The derived fact ${d.code} is listed twice`);
    seenDerived.add(d.code);
    const src = fact(d.fact, where);
    let out: string[] = [];
    if (d.kind === 'map') {
      known(d, ['code', 'kind', 'fact', 'values', 'default'], where, fail);
      if (src && src.type !== 'code' && src.type !== 'boolean' && src.type !== 'integer') fail(`${where} cannot group ${src.key}`);
      if (!d.values || typeof d.values !== 'object' || Object.keys(d.values).length === 0) fail(`${where} needs at least one value`);
      for (const [k, v] of Object.entries(d.values ?? {})) {
        if (src) {
          const p = valueProblem(src, parseKey(src, k), codesOf(src));
          if (p) fail(`${where}: ${p}`);
        }
        if (typeof v !== 'string' || !v) fail(`${where}: the value for '${k}' must be a code`);
      }
      if (d.default !== undefined && (typeof d.default !== 'string' || !d.default)) fail(`${where}: the default must be a code`);
      out = [...new Set([...Object.values(d.values ?? {}), ...(d.default ? [d.default] : [])])];
    } else if (d.kind === 'bands') {
      known(d, ['code', 'kind', 'fact', 'bands'], where, fail);
      if (src && src.type !== 'integer') fail(`${where}: bands need a whole number, and ${src.key} is a ${src.type}`);
      if (!Array.isArray(d.bands) || d.bands.length === 0) fail(`${where} needs at least one band`);
      const froms = new Set<number>();
      for (const b of d.bands ?? []) {
        if (!Number.isSafeInteger(b?.from) || typeof b?.value !== 'string' || !b.value) fail(`${where}: a band needs from and a code`);
        else if (froms.has(b.from)) fail(`${where}: the band from ${b.from} is listed twice`);
        else froms.add(b.from);
      }
      out = [...new Set((d.bands ?? []).map((b) => b?.value).filter((v): v is string => typeof v === 'string'))];
    } else {
      fail(`${where}: unknown kind '${(d as { kind?: unknown }).kind}'`);
    }
    const key = `${DERIVED}${d.code}`;
    derivedCodes.set(key, out);
    facts.set(key, { key, type: 'code', owner: src?.owner ?? 'catalog', occasions: src?.occasions ?? [] });
  }

  // The base premium.
  const base = c.base;
  if (!base || typeof base !== 'object' || !Array.isArray(base.facts) || base.facts.length < 1 || base.facts.length > 2) {
    fail('base needs one or two facts');
  } else {
    known(base, ['facts', 'rows'], 'base', fail);
    const defs = base.facts.map((f) => fact(f, 'base'));
    if (!Array.isArray(base.rows) || base.rows.length === 0) fail('base needs at least one row');
    const seen = new Set<string>();
    for (const r of base.rows ?? []) {
      if (!r || !Array.isArray(r.values) || r.values.length !== base.facts.length || !amount(r.amount)) {
        fail(`A base row needs ${base.facts.length} value${base.facts.length === 1 ? '' : 's'} and an amount`);
        continue;
      }
      r.values.forEach((v, i) => {
        const d = defs[i];
        const p = d && valueProblem(d, v, codesOf(d));
        if (p) fail(`base: ${p}`);
      });
      const key = JSON.stringify(r.values);
      if (seen.has(key)) fail(`The base row for ${r.values.join(', ')} is listed twice`);
      seen.add(key);
    }
  }

  // The factors.
  if (!Array.isArray(c.factors)) fail('factors must be a list');
  const codes = new Set<string>();
  for (const f of c.factors ?? []) {
    if (!f || typeof f !== 'object' || !CODE.test(f.code ?? '')) {
      fail(`Invalid factor code '${f?.code}': small letters, digits and hyphens`);
      continue;
    }
    const where = `The factor ${f.code}`;
    if (codes.has(f.code)) fail(`${where} is listed twice`);
    codes.add(f.code);
    if (f.labels !== undefined && (typeof f.labels !== 'object' || f.labels === null || Object.entries(f.labels).some(([k, v]) => !/^[a-z]{2}$/.test(k) || typeof v !== 'string' || !v))) {
      fail(`${where}: labels are text per language code, e.g. sv`);
    }
    if (f.when !== undefined) for (const p of conditionProblems(f.when, facts, codesOf)) fail(`${where}: ${p}`);
    if (f.default !== undefined && !bp(f.default)) fail(`${where}: the default must be 1-1 000 000 basis points`);
    const common = ['code', 'labels', 'when', 'default', 'kind'];
    if (f.kind === 'bands') {
      known(f, [...common, 'fact', 'bands'], where, fail);
      const src = fact(f.fact, where);
      if (src && src.type !== 'integer') fail(`${where}: bands need a whole number, and ${src.key} is a ${src.type}`);
      if (!Array.isArray(f.bands) || f.bands.length === 0) fail(`${where} needs at least one band`);
      const froms = new Set<number>();
      for (const b of f.bands ?? []) {
        if (!Number.isSafeInteger(b?.from) || !bp(b?.bp)) fail(`${where}: a band needs from and a factor of 1-1 000 000 basis points`);
        else if (froms.has(b.from)) fail(`${where}: the band from ${b.from} is listed twice`);
        else froms.add(b.from);
      }
    } else if (f.kind === 'map') {
      known(f, [...common, 'fact', 'values'], where, fail);
      const src = fact(f.fact, where);
      if (src && src.type === 'date') fail(`${where}: a map cannot read a date`);
      tableProblems(f.values, src, where, codesOf, bp, fail);
    } else if (f.kind === 'grid') {
      known(f, [...common, 'facts', 'values'], where, fail);
      if (!Array.isArray(f.facts) || f.facts.length !== 2) {
        fail(`${where}: a grid needs two facts`);
        continue;
      }
      const [a, b] = f.facts.map((k) => fact(k, where));
      for (const d of [a, b]) if (d && d.type === 'date') fail(`${where}: a grid cannot read a date`);
      if (!f.values || typeof f.values !== 'object' || Object.keys(f.values).length === 0) fail(`${where} needs at least one row`);
      for (const [k, row] of Object.entries(f.values ?? {})) {
        if (a) {
          const p = valueProblem(a, parseKey(a, k), codesOf(a));
          if (p) fail(`${where}: ${p}`);
        }
        tableProblems(row, b, `${where}, row ${k}`, codesOf, bp, fail);
      }
    } else {
      fail(`${where}: unknown kind '${(f as { kind?: unknown }).kind}'`);
    }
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
  known(c, ['market', 'currency', 'base', 'zones', 'derived', 'factors', 'minimumAnnual', 'roundTo', 'lifeRates'], 'the tariff', fail);
  // A fact both in a condition and in the table is reported once.
  return [...new Set(errors)];
}

/** A table key as the value it stands for: 'true' for yes, '3' for 3. */
function parseKey(def: FactDefinition, k: string): unknown {
  if (def.type === 'boolean') return k === 'true' ? true : k === 'false' ? false : k;
  if (def.type === 'integer') return /^-?\d+$/.test(k) ? Number(k) : k;
  return k;
}

function tableProblems(
  table: Record<string, number> | undefined,
  def: FactDefinition | undefined,
  where: string,
  codesOf: CodesOf,
  bp: (n: unknown) => boolean,
  fail: (m: string) => void,
) {
  if (!table || typeof table !== 'object' || Object.keys(table).length === 0) {
    fail(`${where} needs at least one value`);
    return;
  }
  for (const [k, v] of Object.entries(table)) {
    if (def) {
      const p = valueProblem(def, parseKey(def, k), codesOf(def));
      if (p) fail(`${where}: ${p}`);
    }
    if (!bp(v)) fail(`${where}: the factor for '${k}' must be 1-1 000 000 basis points`);
  }
}

/**
 * The tariff.v2 that prices as the tariff.v1 does (ADR 0045): the base premium
 * over species and annual limit, the breed group as a derived fact, an age
 * factor per species and the factors for breed group, deductible and zone, in
 * tariff.v1's order. Labels are left out: they are the insurer's text. Pure.
 */
export function tariffV2From(v1: TariffContent): TariffV2Content {
  const species = [...new Set(v1.ageBands.map((a) => a.species))];
  return {
    market: v1.market,
    currency: v1.currency,
    base: { facts: ['animal.species', 'cover.annualLimit'], rows: v1.basePremiums.map((b) => ({ values: [b.species, b.annualLimit], amount: b.amount })) },
    zones: { prefixes: { ...v1.zones }, default: v1.defaultZone },
    derived: [{ code: 'breed-group', kind: 'map', fact: 'animal.breed', values: { ...v1.breedGroups }, default: v1.defaultBreedGroup }],
    factors: [
      ...species.map(
        (s): TariffFactor => ({
          code: species.length === 1 ? 'age' : `age-${s}`,
          kind: 'bands',
          fact: 'animal.ageYears',
          bands: v1.ageBands.filter((a) => a.species === s).map((a) => ({ from: a.fromYears, bp: a.bp })),
          ...(species.length === 1 ? {} : { when: { fact: 'animal.species', op: 'eq', value: s } }),
        }),
      ),
      { code: 'breed-group', kind: 'map', fact: `${DERIVED}breed-group`, values: { ...v1.breedGroupFactors } },
      { code: 'deductible', kind: 'map', fact: 'cover.deductible', values: { ...v1.deductibleFactors } },
      { code: 'zone', kind: 'map', fact: 'holder.zone', values: { ...v1.zoneFactors } },
    ],
    minimumAnnual: v1.minimumAnnual,
    roundTo: v1.roundTo,
    ...(v1.lifeRates ? { lifeRates: v1.lifeRates.map((r) => ({ ...r })) } : {}),
  };
}

/**
 * The facts a tariff.v2 reads, without repeats and with derived facts replaced
 * by what they read: what a channel must ask for (ADR 0045). Pure.
 */
export function tariffV2Facts(t: TariffV2Content): string[] {
  const out: string[] = [];
  const add = (key: string) => {
    if (key.startsWith(DERIVED)) {
      const d = (t.derived ?? []).find((x) => `${DERIVED}${x.code}` === key);
      if (d) add(d.fact);
    } else if (!out.includes(key)) out.push(key);
  };
  const walk = (c: Condition) => {
    if ('all' in c) c.all.forEach(walk);
    else if ('any' in c) c.any.forEach(walk);
    else if ('not' in c) walk(c.not);
    else add(c.fact);
  };
  t.base.facts.forEach(add);
  for (const f of t.factors) {
    if (f.when) walk(f.when);
    if (f.kind === 'grid') f.facts.forEach(add);
    else add(f.fact);
  }
  return out;
}

/** What a tariff.v2 cannot price for a product: the checks tariffCoverage makes, where the tariff's form allows them. */
export function tariffV2Coverage(
  t: TariffV2Content,
  product: { species: string[]; annualLimits: number[]; deductibleOptions: string[]; life?: boolean },
): string[] {
  const out: string[] = [];
  const iSpecies = t.base.facts.indexOf('animal.species');
  const iLimit = t.base.facts.indexOf('cover.annualLimit');
  if (t.base.facts.every((f) => f === 'animal.species' || f === 'cover.annualLimit')) {
    for (const species of product.species) {
      for (const limit of product.annualLimits) {
        const found = t.base.rows.some((r) => (iSpecies < 0 || r.values[iSpecies] === species) && (iLimit < 0 || r.values[iLimit] === limit));
        if (!found) out.push(`No base premium for ${species} with annual limit ${limit}`);
      }
    }
  }
  for (const f of t.factors) {
    if (f.kind !== 'map' || f.fact !== 'cover.deductible' || f.when || f.default !== undefined) continue;
    for (const d of product.deductibleOptions) if (f.values[d] === undefined) out.push(`No factor for deductible ${d}`);
  }
  if (product.life) {
    for (const species of product.species) if (!(t.lifeRates ?? []).some((r) => r.species === species && r.fromYears === 0)) out.push(`No life rates for ${species}`);
  }
  return out;
}
