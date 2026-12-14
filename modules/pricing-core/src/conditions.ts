/**
 * Conditions (ADR 0045, point 4): a small language as data, not formulas. A
 * condition is a comparison of one fact with a value, or all, any or not of
 * other conditions. No variables, arithmetic or calls, so a condition can be
 * checked before it is published and explained to a customer.
 *
 * Pure: no I/O and no text for users.
 */
import type { FactDefinition } from './facts.ts';

/** A fact's value: a code, a whole number or yes/no. */
export type FactValue = string | number | boolean;

/** Facts by their key in the catalog, e.g. 'animal.neutered'. A fact that is not known is left out. */
export type Facts = Readonly<Record<string, FactValue | undefined>>;

export const CONDITION_OPS = ['eq', 'ne', 'in', 'gte', 'lt', 'between'] as const;
export type ConditionOp = (typeof CONDITION_OPS)[number];

/** A comparison. `in` takes a list, `between` two bounds that are both included. */
export interface Comparison {
  fact: string;
  op: ConditionOp;
  value: FactValue | FactValue[];
}

export type Condition = Comparison | { all: Condition[] } | { any: Condition[] } | { not: Condition };

/** The most combinations (all, any, not) inside each other. */
export const MAX_CONDITION_DEPTH = 3;

const ordered = (a: FactValue, b: FactValue) => (typeof a === 'number' && typeof b === 'number') || (typeof a === 'string' && typeof b === 'string');

/**
 * Whether the condition holds. `read` gives a fact's value, undefined when it
 * is not known; a comparison on a fact that is not known does not hold, so
 * `not` of it does. Facts are read in order and only as far as needed, so the
 * same facts give the same reads.
 */
export function holds(c: Condition, read: (key: string) => FactValue | undefined): boolean {
  if ('all' in c) return c.all.every((x) => holds(x, read));
  if ('any' in c) return c.any.some((x) => holds(x, read));
  if ('not' in c) return !holds(c.not, read);
  const v = read(c.fact);
  if (v === undefined) return false;
  const w = c.value;
  switch (c.op) {
    case 'eq':
      return v === w;
    case 'ne':
      return v !== w;
    case 'in':
      return Array.isArray(w) && w.includes(v);
    case 'gte':
      return !Array.isArray(w) && ordered(v, w) && v >= w;
    case 'lt':
      return !Array.isArray(w) && ordered(v, w) && v < w;
    case 'between':
      return Array.isArray(w) && w.length === 2 && ordered(v, w[0]!) && ordered(v, w[1]!) && v >= w[0]! && v <= w[1]!;
  }
}

/** The operators each type of fact allows. */
const OPS_FOR: Record<FactDefinition['type'], readonly ConditionOp[]> = {
  integer: CONDITION_OPS,
  date: CONDITION_OPS,
  code: ['eq', 'ne', 'in'],
  boolean: ['eq', 'ne'],
};

/** Whether a value fits a fact's type, and its fixed codes if it has them. */
export function valueProblem(def: FactDefinition, v: unknown, codes?: readonly string[]): string | null {
  switch (def.type) {
    case 'integer':
      return Number.isSafeInteger(v) ? null : `${def.key} takes whole numbers, not ${JSON.stringify(v)}`;
    case 'boolean':
      return typeof v === 'boolean' ? null : `${def.key} takes true or false, not ${JSON.stringify(v)}`;
    case 'date':
      return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? null : `${def.key} takes dates, not ${JSON.stringify(v)}`;
    case 'code':
      if (typeof v !== 'string' || !v) return `${def.key} takes codes, not ${JSON.stringify(v)}`;
      return codes && !codes.includes(v) ? `${def.key} has no code '${v}'` : null;
  }
}

/** The fixed codes of a fact, when the catalog or the tariff knows them. */
export type CodesOf = (def: FactDefinition) => readonly string[] | undefined;

/** A fact's codes from the catalog alone: only a fixed list. */
export const catalogCodes: CodesOf = (def) => (def.codes && 'values' in def.codes ? def.codes.values : undefined);

/**
 * What is wrong with a condition, if anything (ADR 0045): the fact is in the
 * catalog, the operator fits its type, the values fit the fact. Empty: valid.
 */
export function conditionProblems(c: unknown, facts: ReadonlyMap<string, FactDefinition>, codesOf: CodesOf = catalogCodes, depth = 0): string[] {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return ['A condition must be an object'];
  const keys = Object.keys(c);
  const o = c as Record<string, unknown>;
  for (const combo of ['all', 'any'] as const) {
    if (combo in o) {
      if (keys.length !== 1) return [`A condition with ${combo} has nothing else`];
      if (depth >= MAX_CONDITION_DEPTH) return [`Conditions are at most ${MAX_CONDITION_DEPTH} combinations deep`];
      const list = o[combo];
      if (!Array.isArray(list) || list.length === 0) return [`${combo} needs at least one condition`];
      return list.flatMap((x) => conditionProblems(x, facts, codesOf, depth + 1));
    }
  }
  if ('not' in o) {
    if (keys.length !== 1) return ['A condition with not has nothing else'];
    if (depth >= MAX_CONDITION_DEPTH) return [`Conditions are at most ${MAX_CONDITION_DEPTH} combinations deep`];
    return conditionProblems(o.not, facts, codesOf, depth + 1);
  }
  const unknown = keys.filter((k) => k !== 'fact' && k !== 'op' && k !== 'value');
  if (unknown.length) return [`Unknown field '${unknown[0]}' in a condition`];
  const def = typeof o.fact === 'string' ? facts.get(o.fact) : undefined;
  if (!def) return [`The fact '${String(o.fact)}' is not in the catalog`];
  const op = o.op as ConditionOp;
  if (!CONDITION_OPS.includes(op)) return [`Unknown operator '${String(o.op)}'`];
  if (!OPS_FOR[def.type].includes(op)) return [`The operator ${op} does not fit ${def.key}, which is ${def.type === 'integer' ? 'an' : 'a'} ${def.type}`];
  const codes = codesOf(def);
  const one = (v: unknown) => valueProblem(def, v, codes);
  const out: string[] = [];
  if (op === 'in') {
    if (!Array.isArray(o.value) || o.value.length === 0) return [`in on ${def.key} needs a list of values`];
    for (const v of o.value) {
      const p = one(v);
      if (p) out.push(p);
    }
  } else if (op === 'between') {
    if (!Array.isArray(o.value) || o.value.length !== 2) return [`between on ${def.key} needs two values`];
    for (const v of o.value) {
      const p = one(v);
      if (p) out.push(p);
    }
    if (!out.length && (o.value[0] as number | string) > (o.value[1] as number | string)) out.push(`between on ${def.key} needs the lower value first`);
  } else {
    const p = one(o.value);
    if (p) out.push(p);
  }
  return out;
}

/** The catalog facts a condition reads, in order, without repeats. */
export function conditionFacts(c: Condition): string[] {
  if ('all' in c) return [...new Set(c.all.flatMap(conditionFacts))];
  if ('any' in c) return [...new Set(c.any.flatMap(conditionFacts))];
  if ('not' in c) return conditionFacts(c.not);
  return [c.fact];
}
