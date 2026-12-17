/**
 * tariff.v2 and price-terms.v2 as forms instead of JSON (ADR 0045). A factor
 * reads a fact from the catalog, its table one row per value; a rule has
 * condition rows of fact, operator and value with all or any, and an effect in
 * per cent or in money a year. Amounts in major units, factors as decimals and
 * per cent as in tariff.v1's form. A condition deeper than the rows is kept
 * as it is, to be edited as JSON. The API checks everything against the
 * catalog again. Pure; tested with node:test.
 *
 * A problem is a message id, with the factor's or rule's code after a `|`
 * when it is about one of them.
 */
import { toMajorText } from './claim-form.ts';
import { toMinorUnits } from './settings-logic.ts';
import { factorOf, factorText, lifeRatesOf, pairsOf, percentOf, percentText, rows } from './pricing-form.ts';

type Content = Record<string, any>;
type FactValue = string | number | boolean;
type Labels = Record<string, string>;

export type FactType = 'integer' | 'boolean' | 'code' | 'date';
/** A fact's key and type, as GET /v1/price-facts gives them. */
export type FactTypes = Readonly<Record<string, FactType>>;

export const CONDITION_OPS = ['eq', 'ne', 'in', 'gte', 'lt', 'between'] as const;
export type ConditionOp = (typeof CONDITION_OPS)[number];

/** The prefix of a derived fact's key. */
export const DERIVED = 'derived.';
/** Facts that hold an amount in minor units: shown and written in major units. */
const MONEY_FACTS = new Set(['cover.annualLimit']);
/** A factor's, rule's or grouping's code (PriceCode in the contract). */
const CODE = /^[a-z][a-z0-9-]{0,63}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const isObject = (c: unknown): c is Content => typeof c === 'object' && c !== null;
export const isTariffV2 = (c: unknown): boolean => isObject(c) && Array.isArray(c.factors) && 'base' in c;
export const isPriceTermsV2 = (c: unknown): boolean => isObject(c) && Array.isArray(c.rules);

// Values -------------------------------------------------------------------------------

/** A fact's value as the form shows it. */
export function valueText(fact: string, v: FactValue, currency: string): string {
  return MONEY_FACTS.has(fact) && typeof v === 'number' && currency ? toMajorText(v, currency) : String(v);
}

/** A value written for a fact, as its type has it; null if it cannot be. */
export function valueOf(fact: string, text: string, types: FactTypes, currency: string): FactValue | null {
  const s = text.trim();
  if (!s) return null;
  if (MONEY_FACTS.has(fact)) return toMinorUnits(s, currency);
  const type = fact.startsWith(DERIVED) ? 'code' : types[fact];
  if (type === 'integer' || (!type && /^-?\d+$/.test(s))) return /^-?\d+$/.test(s) ? Number(s) : null;
  if (type === 'boolean' || (!type && (s === 'true' || s === 'false'))) return s === 'true' ? true : s === 'false' ? false : null;
  if (type === 'date') return DAY.test(s) ? s : null;
  return s;
}

/** A table key (a value as text, 'true' or '3') as the form shows it. */
const keyText = (fact: string, key: string, currency: string): string => (MONEY_FACTS.has(fact) && /^\d+$/.test(key) ? valueText(fact, Number(key), currency) : key);

/** A table key written for a fact; null if it is not one of its values. */
function keyOf(fact: string, text: string, types: FactTypes, currency: string): string | null {
  const v = valueOf(fact, text, types, currency);
  return v === null ? null : String(v);
}

// Conditions ---------------------------------------------------------------------------

export interface ConditionRow {
  fact: string;
  op: ConditionOp;
  /** One value; for `in` several, and for `between` two, separated by commas. */
  value: string;
}

export interface ConditionForm {
  join: 'all' | 'any';
  rows: ConditionRow[];
  /** A condition the rows cannot show (not, or one inside another), kept as it is. */
  kept?: unknown;
}

export const emptyCondition = (): ConditionForm => ({ join: 'all', rows: [] });
export const emptyConditionRow = (): ConditionRow => ({ fact: '', op: 'eq', value: '' });

const isComparison = (c: unknown): c is { fact: string; op: ConditionOp; value: FactValue | FactValue[] } =>
  isObject(c) && typeof c.fact === 'string' && (CONDITION_OPS as readonly string[]).includes(c.op);

function rowFrom(c: { fact: string; op: ConditionOp; value: FactValue | FactValue[] }, currency: string): ConditionRow {
  const values = Array.isArray(c.value) ? c.value : [c.value];
  return { fact: c.fact, op: c.op, value: values.map((v) => valueText(c.fact, v, currency)).join(', ') };
}

export function conditionFormFrom(when: unknown, currency: string): ConditionForm {
  if (when === undefined) return emptyCondition();
  if (isComparison(when)) return { join: 'all', rows: [rowFrom(when, currency)] };
  for (const join of ['all', 'any'] as const) {
    const list = isObject(when) ? when[join] : undefined;
    if (Array.isArray(list) && list.length && list.every(isComparison)) return { join, rows: list.map((c) => rowFrom(c, currency)) };
  }
  return { join: 'all', rows: [], kept: when };
}

/** The condition the form gives: undefined for none, null if a row is not right. */
export function conditionOf(f: ConditionForm, types: FactTypes, currency: string): Content | undefined | null {
  if (!f.rows.length) return f.kept as Content | undefined;
  const out: Content[] = [];
  for (const r of f.rows) {
    if (!r.fact) return null;
    const parts = r.op === 'in' || r.op === 'between' ? r.value.split(',') : [r.value];
    const values = parts.map((p) => valueOf(r.fact, p, types, currency));
    if (values.some((v) => v === null)) return null;
    if (r.op === 'between' && values.length !== 2) return null;
    out.push({ fact: r.fact, op: r.op, value: r.op === 'in' || r.op === 'between' ? values : values[0] });
  }
  return out.length === 1 ? out[0] : { [f.join]: out };
}

/** The facts the rows read, to tell the catalog's from those it does not have. */
export const conditionRowFacts = (f: ConditionForm): string[] => f.rows.map((r) => r.fact).filter(Boolean);

// Labels -------------------------------------------------------------------------------

const labelsOf = (labels: Labels): Labels | undefined => {
  const out = Object.fromEntries(Object.entries(labels).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));
  return Object.keys(out).length ? out : undefined;
};

// tariff.v2 ----------------------------------------------------------------------------

export interface DerivedForm {
  code: string;
  kind: 'map' | 'bands';
  fact: string;
  /** map: value = code per line. bands: from = code per line. */
  table: string;
  /** map: the code of a value not listed. */
  default: string;
}

export interface FactorForm {
  code: string;
  kind: 'bands' | 'map' | 'grid';
  fact: string;
  /** grid: the second fact. */
  fact2: string;
  /** bands: from = factor. map: value = factor. grid: first; second; factor. One per line. */
  table: string;
  /** The factor of a value that is missing or not listed; empty: such a value cannot be priced. */
  default: string;
  labels: Labels;
  when: ConditionForm;
}

export interface TariffV2Form {
  market: string;
  currency: string;
  /** One or two facts the base premium is a table over. */
  baseFacts: string[];
  /** The values then the premium a year per line, e.g. dog; 60000; 3000. */
  baseRows: string;
  /** postal code prefix = zone per line. */
  zones: string;
  defaultZone: string;
  derived: DerivedForm[];
  factors: FactorForm[];
  minimumAnnual: string;
  roundTo: string;
  lifeRates: string;
}

export const emptyDerived = (): DerivedForm => ({ code: '', kind: 'map', fact: '', table: '', default: '' });
export const emptyFactor = (): FactorForm => ({ code: '', kind: 'map', fact: '', fact2: '', table: '', default: '', labels: {}, when: emptyCondition() });

function factorFormFrom(f: Content, cur: string): FactorForm {
  const fact = f.kind === 'grid' ? (f.facts?.[0] ?? '') : (f.fact ?? '');
  const fact2 = f.kind === 'grid' ? (f.facts?.[1] ?? '') : '';
  const table =
    f.kind === 'bands'
      ? (f.bands ?? []).map((b: Content) => `${keyText(fact, String(b.from), cur)} = ${factorText(b.bp)}`).join('\n')
      : f.kind === 'grid'
        ? Object.entries((f.values ?? {}) as Record<string, Record<string, number>>)
            .flatMap(([a, inner]) => Object.entries(inner).map(([b, bp]) => `${keyText(fact, a, cur)}; ${keyText(fact2, b, cur)}; ${factorText(bp)}`))
            .join('\n')
        : Object.entries((f.values ?? {}) as Record<string, number>)
            .map(([k, bp]) => `${keyText(fact, k, cur)} = ${factorText(bp)}`)
            .join('\n');
  return {
    code: f.code ?? '',
    kind: f.kind ?? 'map',
    fact,
    fact2,
    table,
    default: f.default !== undefined ? factorText(f.default) : '',
    labels: { ...(f.labels ?? {}) },
    when: conditionFormFrom(f.when, cur),
  };
}

function derivedFormFrom(d: Content, cur: string): DerivedForm {
  return {
    code: d.code ?? '',
    kind: d.kind ?? 'map',
    fact: d.fact ?? '',
    table:
      d.kind === 'bands'
        ? (d.bands ?? []).map((b: Content) => `${keyText(d.fact, String(b.from), cur)} = ${b.value}`).join('\n')
        : Object.entries((d.values ?? {}) as Record<string, string>)
            .map(([k, v]) => `${keyText(d.fact, k, cur)} = ${v}`)
            .join('\n'),
    default: d.default ?? '',
  };
}

export function tariffV2FormFrom(c: Content): TariffV2Form {
  const cur = c.currency ?? '';
  const money = (m: number | undefined) => (m === undefined || !cur ? '' : toMajorText(m, cur));
  const baseFacts: string[] = [...(c.base?.facts ?? [])];
  return {
    market: c.market ?? '',
    currency: cur,
    baseFacts,
    baseRows: (c.base?.rows ?? [])
      .map((r: Content) => [...(r.values as FactValue[]).map((v, i) => valueText(baseFacts[i] ?? '', v, cur)), money(r.amount)].join('; '))
      .join('\n'),
    zones: Object.entries((c.zones?.prefixes ?? {}) as Record<string, string>)
      .map(([k, v]) => `${k} = ${v}`)
      .join('\n'),
    defaultZone: c.zones?.default ?? '',
    derived: (c.derived ?? []).map((d: Content) => derivedFormFrom(d, cur)),
    factors: (c.factors ?? []).map((f: Content) => factorFormFrom(f, cur)),
    minimumAnnual: money(c.minimumAnnual),
    roundTo: money(c.roundTo),
    lifeRates: (c.lifeRates ?? []).map((r: Content) => `${r.species}; ${r.fromYears}; ${percentText(r.bp)}`).join('\n'),
  };
}

function baseOf(f: TariffV2Form, types: FactTypes) {
  const facts = f.baseFacts.filter(Boolean);
  if (!facts.length || facts.length > 2 || new Set(facts).size !== facts.length) return null;
  const out: { values: FactValue[]; amount: number }[] = [];
  for (const row of rows(f.baseRows)) {
    if (row.length !== facts.length + 1) return null;
    const values = facts.map((fact, i) => valueOf(fact, row[i]!, types, f.currency));
    const amount = toMinorUnits(row.at(-1)!, f.currency);
    if (values.some((v) => v === null) || amount === null) return null;
    out.push({ values: values as FactValue[], amount });
  }
  return out.length ? { facts, rows: out } : null;
}

/** "from = x" lines as bands, ordered by from; null if a line is not. */
function bandsOf<T>(fact: string, text: string, types: FactTypes, cur: string, item: (v: string) => T | null): { from: number; value: T }[] | null {
  const p = pairsOf(text);
  if (!p || !Object.keys(p).length) return null;
  const out: { from: number; value: T }[] = [];
  for (const [k, v] of Object.entries(p)) {
    const from = valueOf(fact, k, types, cur);
    const value = item(v);
    if (typeof from !== 'number' || value === null) return null;
    out.push({ from, value });
  }
  return out.sort((a, b) => a.from - b.from);
}

/** "value = x" lines as a table on the fact's values; null if a line is not. */
function mapOf<T>(fact: string, text: string, types: FactTypes, cur: string, item: (v: string) => T | null): Record<string, T> | null {
  const p = pairsOf(text);
  if (!p || !Object.keys(p).length) return null;
  const out: Record<string, T> = {};
  for (const [k, v] of Object.entries(p)) {
    const key = keyOf(fact, k, types, cur);
    const value = item(v);
    if (key === null || value === null || out[key] !== undefined) return null;
    out[key] = value;
  }
  return out;
}

const codeItem = (v: string) => (v.trim() ? v.trim() : null);

function derivedOf(d: DerivedForm, types: FactTypes, cur: string): Content | null {
  if (!CODE.test(d.code) || !d.fact) return null;
  if (d.kind === 'bands') {
    const bands = bandsOf(d.fact, d.table, types, cur, codeItem);
    return bands ? { code: d.code, kind: 'bands', fact: d.fact, bands: bands.map((b) => ({ from: b.from, value: b.value })) } : null;
  }
  const values = mapOf(d.fact, d.table, types, cur, codeItem);
  if (!values) return null;
  return { code: d.code, kind: 'map', fact: d.fact, values, ...(d.default.trim() ? { default: d.default.trim() } : {}) };
}

function factorOfForm(f: FactorForm, types: FactTypes, cur: string): Content | null {
  if (!CODE.test(f.code) || !f.fact) return null;
  const when = conditionOf(f.when, types, cur);
  const def = f.default.trim() ? factorOf(f.default) : undefined;
  if (when === null || def === null) return null;
  const common = { code: f.code, ...(labelsOf(f.labels) ? { labels: labelsOf(f.labels) } : {}), ...(when ? { when } : {}), ...(def !== undefined ? { default: def } : {}) };
  if (f.kind === 'bands') {
    const bands = bandsOf(f.fact, f.table, types, cur, factorOf);
    return bands ? { ...common, kind: 'bands', fact: f.fact, bands: bands.map((b) => ({ from: b.from, bp: b.value })) } : null;
  }
  if (f.kind === 'grid') {
    if (!f.fact2 || f.fact2 === f.fact) return null;
    const values: Record<string, Record<string, number>> = {};
    for (const row of rows(f.table)) {
      const [a, b, factor, ...rest] = row;
      const ka = keyOf(f.fact, a ?? '', types, cur);
      const kb = keyOf(f.fact2, b ?? '', types, cur);
      const bp = factorOf(factor ?? '');
      if (ka === null || kb === null || bp === null || rest.length || values[ka]?.[kb] !== undefined) return null;
      (values[ka] ??= {})[kb] = bp;
    }
    return Object.keys(values).length ? { ...common, kind: 'grid', facts: [f.fact, f.fact2], values } : null;
  }
  const values = mapOf(f.fact, f.table, types, cur, factorOf);
  return values ? { ...common, kind: 'map', fact: f.fact, values } : null;
}

export function tariffV2FormProblems(f: TariffV2Form, types: FactTypes): string[] {
  const out: string[] = [];
  const cur = f.currency.trim();
  if (!/^[A-Z]{2}$/.test(f.market.trim())) out.push('product.badMarket');
  if (!/^[A-Z]{3}$/.test(cur)) return [...out, 'product.badCurrency'];
  if (!baseOf(f, types)) out.push('tariff2.badBase');
  const zones = pairsOf(f.zones);
  if (!zones || !Object.keys(zones).every((p) => /^\d+$/.test(p)) || !f.defaultZone.trim()) out.push('tariff2.badZones');
  const codes = new Set<string>();
  for (const d of f.derived) {
    if (!derivedOf(d, types, cur)) out.push(`tariff2.badDerived|${d.code || '?'}`);
    else if (codes.has(`d:${d.code}`)) out.push(`tariff2.sameCode|${d.code}`);
    codes.add(`d:${d.code}`);
  }
  for (const x of f.factors) {
    if (conditionOf(x.when, types, cur) === null) out.push(`price.badCondition|${x.code || '?'}`);
    else if (!factorOfForm(x, types, cur)) out.push(`tariff2.badFactor|${x.code || '?'}`);
    else if (codes.has(`f:${x.code}`)) out.push(`tariff2.sameCode|${x.code}`);
    codes.add(`f:${x.code}`);
  }
  if (toMinorUnits(f.minimumAnnual, cur) === null) out.push('tariff.badMinimum');
  const r = toMinorUnits(f.roundTo, cur);
  if (r === null || r < 1) out.push('tariff.badRoundTo');
  if (lifeRatesOf(f.lifeRates) === null) out.push('tariff.badLifeRates');
  return out;
}

export function tariffV2ContentFrom(f: TariffV2Form, types: FactTypes, base: Content = {}): Content {
  const cur = f.currency.trim();
  const { lifeRates: _l, derived: _d, ...rest } = base;
  const lifeRates = lifeRatesOf(f.lifeRates)!;
  return {
    ...rest,
    market: f.market.trim(),
    currency: cur,
    base: baseOf(f, types),
    zones: { prefixes: pairsOf(f.zones), default: f.defaultZone.trim() },
    ...(f.derived.length ? { derived: f.derived.map((d) => derivedOf(d, types, cur)) } : {}),
    factors: f.factors.map((x) => factorOfForm(x, types, cur)),
    minimumAnnual: toMinorUnits(f.minimumAnnual, cur),
    roundTo: toMinorUnits(f.roundTo, cur),
    ...(lifeRates.length ? { lifeRates } : {}),
  };
}

/** The facts a factor or the base may read: the catalog's and the derived ones before it. */
export function factChoices(catalog: readonly string[], derived: readonly DerivedForm[]): string[] {
  return [...catalog, ...derived.map((d) => d.code).filter((c) => CODE.test(c)).map((c) => `${DERIVED}${c}`)];
}

// price-terms.v2 -----------------------------------------------------------------------

export interface RuleForm {
  code: string;
  labels: Labels;
  validFrom: string;
  validTo: string;
  when: ConditionForm;
  effect: 'percent' | 'amount';
  /** Per cent, or an amount a year in major units. */
  value: string;
  exclusive: string;
}

export interface PriceTermsV2Form {
  market: string;
  currency: string;
  rules: RuleForm[];
  maxTotalDiscount: string;
}

export const emptyRule = (): RuleForm => ({ code: '', labels: {}, validFrom: '', validTo: '', when: emptyCondition(), effect: 'percent', value: '', exclusive: '' });

export function priceTermsV2FormFrom(c: Content): PriceTermsV2Form {
  const cur = c.currency ?? '';
  return {
    market: c.market ?? '',
    currency: cur,
    rules: (c.rules ?? []).map(
      (r: Content): RuleForm => ({
        code: r.code ?? '',
        labels: { ...(r.labels ?? {}) },
        validFrom: r.validFrom ?? '',
        validTo: r.validTo ?? '',
        when: conditionFormFrom(r.when, cur),
        effect: r.effect && 'amount' in r.effect ? 'amount' : 'percent',
        value: !r.effect ? '' : 'amount' in r.effect ? (cur ? toMajorText(r.effect.amount, cur) : '') : percentText(r.effect.bp),
        exclusive: r.exclusive ?? '',
      }),
    ),
    maxTotalDiscount: c.maxTotalDiscountBp !== undefined ? percentText(c.maxTotalDiscountBp) : '',
  };
}

function ruleOf(r: RuleForm, types: FactTypes, cur: string): Content | null {
  const when = conditionOf(r.when, types, cur);
  const amount = r.effect === 'amount' ? toMinorUnits(r.value, cur) : null;
  const bp = r.effect === 'percent' ? percentOf(r.value) : null;
  const from = r.validFrom.trim();
  const to = r.validTo.trim();
  if (!CODE.test(r.code) || when === null) return null;
  if ((from && !DAY.test(from)) || (to && (!DAY.test(to) || (from && to <= from)))) return null;
  if (r.exclusive.trim() && !CODE.test(r.exclusive.trim())) return null;
  if (r.effect === 'amount' ? !amount : bp === null) return null;
  return {
    code: r.code,
    ...(labelsOf(r.labels) ? { labels: labelsOf(r.labels) } : {}),
    ...(from ? { validFrom: from } : {}),
    ...(to ? { validTo: to } : {}),
    ...(when ? { when } : {}),
    effect: r.effect === 'amount' ? { amount } : { bp },
    ...(r.exclusive.trim() ? { exclusive: r.exclusive.trim() } : {}),
  };
}

export function priceTermsV2FormProblems(f: PriceTermsV2Form, types: FactTypes): string[] {
  const out: string[] = [];
  const cur = f.currency.trim();
  if (!/^[A-Z]{2}$/.test(f.market.trim())) out.push('product.badMarket');
  if (!/^[A-Z]{3}$/.test(cur)) return [...out, 'product.badCurrency'];
  const codes = new Set<string>();
  for (const r of f.rules) {
    if (conditionOf(r.when, types, cur) === null) out.push(`price.badCondition|${r.code || '?'}`);
    else if (!ruleOf(r, types, cur)) out.push(`terms2.badRule|${r.code || '?'}`);
    else if (codes.has(r.code)) out.push(`tariff2.sameCode|${r.code}`);
    codes.add(r.code);
  }
  if (percentOf(f.maxTotalDiscount) === null) out.push('terms.badMax');
  return out;
}

export function priceTermsV2ContentFrom(f: PriceTermsV2Form, types: FactTypes, base: Content = {}): Content {
  const cur = f.currency.trim();
  return {
    ...base,
    market: f.market.trim(),
    currency: cur,
    rules: f.rules.map((r) => ruleOf(r, types, cur)),
    maxTotalDiscountBp: percentOf(f.maxTotalDiscount),
  };
}

// Lists --------------------------------------------------------------------------------

/** The list with item i moved one step up (by -1) or down (by 1). */
export function moved<T>(list: readonly T[], i: number, by: -1 | 1): T[] {
  const j = i + by;
  if (j < 0 || j >= list.length) return [...list];
  const out = [...list];
  [out[i], out[j]] = [out[j]!, out[i]!];
  return out;
}

/** A condition in one line, e.g. "animal.species = dog and term.transaction = issue". */
export function conditionText(when: unknown, currency: string): string {
  const f = conditionFormFrom(when, currency);
  if (f.kept) return '…';
  const op: Record<ConditionOp, string> = { eq: '=', ne: '≠', in: '∈', gte: '≥', lt: '<', between: '∈' };
  return f.rows.map((r) => `${r.fact} ${op[r.op]} ${r.op === 'in' || r.op === 'between' ? `[${r.value}]` : r.value}`).join(f.join === 'all' ? ' & ' : ' | ');
}
