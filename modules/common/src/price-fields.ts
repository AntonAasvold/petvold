/**
 * Price fields (ADR 0045): the insurer's own facts about an animal or a policy
 * that a price may depend on, such as a horse's use. A field is defined in the
 * reference data (kind `price-field`) and its values are stored on the animal's
 * revision or on the policy's term. Pure: no I/O.
 *
 * A field is never about the policyholder as a person: `appliesTo` is the animal
 * or the policy, nothing else.
 */

export const PRICE_FIELD_TARGETS = ['animal', 'policy'] as const;
export type PriceFieldTarget = (typeof PRICE_FIELD_TARGETS)[number];

export const PRICE_FIELD_TYPES = ['integer', 'boolean', 'code'] as const;
export type PriceFieldType = (typeof PRICE_FIELD_TYPES)[number];

/** One allowed value of a field of type `code`. Never removed, only deactivated. */
export interface PriceFieldCode {
  code: string;
  /** Language tag -> label. */
  labels: Record<string, string>;
  active: boolean;
}

/** What a field is. `appliesTo` and `type` never change once the field exists. */
export interface PriceFieldDefinition {
  appliesTo: PriceFieldTarget;
  type: PriceFieldType;
  /** For type `code`: the allowed values. */
  codes?: PriceFieldCode[];
  /** For type `integer`: the bounds, inclusive. */
  min?: number;
  max?: number;
  /** For an animal field: the species it is asked for. Omitted: every species. */
  species?: string[];
}

/** A field with its key, as the reference data gives it. */
export interface PriceField {
  code: string;
  active: boolean;
  definition: PriceFieldDefinition;
}

/** The value of a field: an integer, true or false, or one of its codes. */
export type PriceFieldValue = number | boolean | string;

/** Field key -> value. */
export type PriceFieldValues = Record<string, PriceFieldValue>;

const CODE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const LANGUAGE_TAG = /^[a-z]{2,3}(-[A-Z]{2})?$/;
const MAX_INTEGER = 1_000_000_000;

/**
 * The problems with a definition, as English messages; empty when it is valid.
 * With `previous`, also what a change may not do: change `appliesTo` or `type`,
 * or remove a code.
 */
export function priceFieldDefinitionProblems(d: PriceFieldDefinition, previous?: PriceFieldDefinition): string[] {
  const out: string[] = [];
  if (!d || typeof d !== 'object') return ['A price field needs a definition'];
  if (!(PRICE_FIELD_TARGETS as readonly string[]).includes(d.appliesTo)) out.push(`appliesTo must be one of ${PRICE_FIELD_TARGETS.join(', ')}`);
  if (!(PRICE_FIELD_TYPES as readonly string[]).includes(d.type)) out.push(`type must be one of ${PRICE_FIELD_TYPES.join(', ')}`);
  if (d.type === 'code') {
    const codes = d.codes ?? [];
    if (codes.length === 0) out.push('A field of type code needs at least one code');
    const seen = new Set<string>();
    for (const c of codes) {
      if (!CODE.test(c?.code ?? '')) out.push(`Invalid code '${c?.code}': lower-case letters, digits and hyphens`);
      else if (seen.has(c.code)) out.push(`The code '${c.code}' is listed twice`);
      seen.add(c?.code);
      const labels = Object.entries(c?.labels ?? {});
      if (labels.length === 0) out.push(`The code '${c?.code}' needs at least one label`);
      for (const [tag, label] of labels) {
        if (!LANGUAGE_TAG.test(tag)) out.push(`Invalid language tag '${tag}' for the code '${c.code}'`);
        if (typeof label !== 'string' || !label.trim() || label.length > 200) out.push(`The label '${tag}' for the code '${c.code}' must be 1-200 characters`);
      }
      if (typeof c?.active !== 'boolean') out.push(`The code '${c?.code}' needs active true or false`);
    }
    if (codes.length > 0 && !codes.some((c) => c.active)) out.push('At least one code must be active');
  } else if (d.codes !== undefined) out.push('Only a field of type code has codes');
  if (d.type === 'integer') {
    for (const [k, v] of [['min', d.min], ['max', d.max]] as const) {
      if (v !== undefined && (!Number.isSafeInteger(v) || Math.abs(v) > MAX_INTEGER)) out.push(`${k} must be an integer`);
    }
    if (d.min !== undefined && d.max !== undefined && d.min > d.max) out.push('min must not be above max');
  } else if (d.min !== undefined || d.max !== undefined) out.push('Only a field of type integer has min and max');
  if (d.species !== undefined) {
    if (d.appliesTo !== 'animal') out.push('Only an animal field has species');
    else if (!Array.isArray(d.species) || d.species.length === 0 || d.species.some((s) => !CODE.test(s))) out.push('species must be a list of species codes');
  }
  if (previous) {
    if (previous.appliesTo !== d.appliesTo) out.push('appliesTo cannot change');
    if (previous.type !== d.type) out.push('type cannot change');
    const now = new Set((d.codes ?? []).map((c) => c.code));
    for (const c of previous.codes ?? []) if (!now.has(c.code)) out.push(`The code '${c.code}' cannot be removed, set active to false`);
  }
  return out;
}

/** Whether the field is asked for on this target, and for an animal of this species. */
export function priceFieldApplies(f: PriceField, target: PriceFieldTarget, species?: string): boolean {
  if (f.definition.appliesTo !== target) return false;
  return target !== 'animal' || !f.definition.species || species === undefined || f.definition.species.includes(species);
}

/**
 * The problems with values for a target, as English messages; empty when they
 * are valid. Every key must be a field for the target (and the species), and
 * every value must fit its type. A value that is already stored may keep an
 * inactive field or code, so a correction of something else still passes.
 */
export function priceFieldValueProblems(
  values: PriceFieldValues,
  fields: ReadonlyMap<string, PriceField>,
  target: PriceFieldTarget,
  opts: { species?: string; stored?: PriceFieldValues } = {},
): string[] {
  if (values === null || typeof values !== 'object' || Array.isArray(values)) return ['fields must be an object of field -> value'];
  const out: string[] = [];
  for (const [key, value] of Object.entries(values)) {
    const f = fields.get(key);
    const kept = opts.stored !== undefined && opts.stored[key] === value;
    if (!f || !priceFieldApplies(f, target, opts.species)) {
      out.push(`'${key}' is not a price field for the ${target}${target === 'animal' && opts.species ? ` (${opts.species})` : ''}`);
      continue;
    }
    if (!f.active && !kept) out.push(`The price field '${key}' is not active`);
    const d = f.definition;
    if (d.type === 'boolean' && typeof value !== 'boolean') out.push(`'${key}' must be true or false`);
    if (d.type === 'integer') {
      if (typeof value !== 'number' || !Number.isSafeInteger(value)) out.push(`'${key}' must be an integer`);
      else if ((d.min !== undefined && value < d.min) || (d.max !== undefined && value > d.max)) {
        out.push(`'${key}' must be ${d.min ?? '…'}-${d.max ?? '…'}`);
      }
    }
    if (d.type === 'code') {
      const c = typeof value === 'string' ? d.codes?.find((x) => x.code === value) : undefined;
      if (!c) out.push(`'${key}' must be one of ${(d.codes ?? []).filter((x) => x.active).map((x) => x.code).join(', ')}`);
      else if (!c.active && !kept) out.push(`The code '${value}' of '${key}' is not active`);
    }
  }
  return out;
}

/** The fields with a stable order of keys, so equal values compare and hash equal. */
export function sortedFieldValues(values: PriceFieldValues | undefined): PriceFieldValues | undefined {
  if (!values || Object.keys(values).length === 0) return undefined;
  return Object.fromEntries(Object.entries(values).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}
