/**
 * The insurer's price fields (ADR 0045) in the back office: the definition of
 * a field under reference data, and its values on an animal or a policy. A
 * value is text in the form: '' for not given, 'true' or 'false', a whole
 * number, or a code. Pure; tested with node:test. The API validates again.
 */

export type FieldType = 'integer' | 'boolean' | 'code';
export type AppliesTo = 'animal' | 'policy';
export type FieldValue = string | number | boolean;

export interface PriceFieldCode {
  code: string;
  labels: Record<string, string>;
  active: boolean;
}

export interface PriceFieldDefinition {
  appliesTo: AppliesTo;
  type: FieldType;
  codes?: PriceFieldCode[];
  min?: number;
  max?: number;
  species?: string[];
}

/** A price field as the reference data gives it. */
export interface PriceFieldItem {
  code: string;
  label: string;
  active: boolean;
  definition?: PriceFieldDefinition;
}

/** The definition as a form: codes one per line as `code; Swedish; English`, an inactive one ending in `; inactive`. */
export interface DefinitionForm {
  appliesTo: AppliesTo;
  type: FieldType;
  codes: string;
  min: string;
  max: string;
  /** Species codes separated by commas; empty: every species. */
  species: string;
}

export const emptyDefinition = (): DefinitionForm => ({ appliesTo: 'animal', type: 'boolean', codes: '', min: '', max: '', species: '' });

const CODE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const INT = /^-?\d+$/;

export function definitionFormFrom(d: PriceFieldDefinition): DefinitionForm {
  return {
    appliesTo: d.appliesTo,
    type: d.type,
    codes: (d.codes ?? []).map((c) => [c.code, c.labels.sv ?? '', c.labels.en ?? '', ...(c.active ? [] : ['inactive'])].join('; ')).join('\n'),
    min: d.min !== undefined ? String(d.min) : '',
    max: d.max !== undefined ? String(d.max) : '',
    species: (d.species ?? []).join(', '),
  };
}

function codesOf(text: string): PriceFieldCode[] | null {
  const out: PriceFieldCode[] = [];
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const [code, sv, en, state, ...rest] = line.split(';').map((x) => x.trim());
    if (!code || !CODE.test(code) || out.some((c) => c.code === code) || (state && state !== 'inactive') || rest.length) return null;
    const labels = Object.fromEntries(Object.entries({ sv, en }).filter(([, l]) => l));
    if (!Object.keys(labels).length) return null;
    out.push({ code, labels: labels as Record<string, string>, active: state !== 'inactive' });
  }
  return out;
}

/**
 * What the API would refuse, as message ids. A changed field keeps where it
 * applies and its type, and keeps every code it had: one is made inactive.
 */
export function definitionProblems(f: DefinitionForm, before?: PriceFieldDefinition): string[] {
  const out: string[] = [];
  if (f.type === 'code') {
    const codes = codesOf(f.codes);
    if (!codes || !codes.length) out.push('priceField.badCodes');
    else if (before?.codes?.some((c) => !codes.some((x) => x.code === c.code))) out.push('priceField.codeRemoved');
  }
  if (f.type === 'integer') {
    if ((f.min.trim() && !INT.test(f.min.trim())) || (f.max.trim() && !INT.test(f.max.trim()))) out.push('priceField.badRange');
    else if (f.min.trim() && f.max.trim() && Number(f.min) > Number(f.max)) out.push('priceField.badRange');
  }
  if (f.appliesTo === 'animal' && f.species.trim() && !f.species.split(',').every((s) => CODE.test(s.trim()))) out.push('priceField.badSpecies');
  return out;
}

/** The definition for PUT /v1/reference-data/price-field/{code}. */
export function definitionBody(f: DefinitionForm): PriceFieldDefinition {
  const species = f.species
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    appliesTo: f.appliesTo,
    type: f.type,
    ...(f.type === 'code' ? { codes: codesOf(f.codes)! } : {}),
    ...(f.type === 'integer' && f.min.trim() ? { min: Number(f.min) } : {}),
    ...(f.type === 'integer' && f.max.trim() ? { max: Number(f.max) } : {}),
    ...(f.appliesTo === 'animal' && species.length ? { species } : {}),
  };
}

/**
 * The fields to show for an animal of a species or a policy: the active ones
 * that apply, and any other that already has a value, so it is not lost.
 */
export function fieldsFor(items: PriceFieldItem[], appliesTo: AppliesTo, species: string | undefined, values: Record<string, FieldValue> = {}): PriceFieldItem[] {
  return items.filter(
    (i) =>
      i.definition?.appliesTo === appliesTo &&
      (values[i.code] !== undefined || (i.active && (!species || !i.definition.species || i.definition.species.includes(species)))),
  );
}

/** Stored values as form text. */
export const fieldsText = (values: Record<string, FieldValue> = {}): Record<string, string> => Object.fromEntries(Object.entries(values).map(([k, v]) => [k, String(v)]));

/** A value as form text from its type, or null if it is not one. */
function parse(d: PriceFieldDefinition, text: string): FieldValue | null {
  const t = text.trim();
  if (d.type === 'boolean') return t === 'true' ? true : t === 'false' ? false : null;
  if (d.type === 'integer') {
    if (!INT.test(t)) return null;
    const n = Number(t);
    return (d.min !== undefined && n < d.min) || (d.max !== undefined && n > d.max) ? null : n;
  }
  return (d.codes ?? []).some((c) => c.code === t) ? t : null;
}

/** The codes of the shown fields whose text is not a value of the field. */
export function fieldProblems(shown: PriceFieldItem[], text: Record<string, string>): string[] {
  return shown.filter((i) => (text[i.code] ?? '').trim() && parse(i.definition!, text[i.code]!) === null).map((i) => i.code);
}

/**
 * Every value, as the API wants them: the stored ones, with each shown field
 * as its text says, and one left empty removed.
 */
export function fieldValues(shown: PriceFieldItem[], text: Record<string, string>, stored: Record<string, FieldValue> = {}): Record<string, FieldValue> {
  const out: Record<string, FieldValue> = { ...stored };
  for (const i of shown) {
    const v = (text[i.code] ?? '').trim() ? parse(i.definition!, text[i.code]!) : null;
    if (v === null) delete out[i.code];
    else out[i.code] = v;
  }
  return out;
}

/** Whether two sets of values are the same. */
export const sameValues = (a: Record<string, FieldValue> = {}, b: Record<string, FieldValue> = {}): boolean =>
  Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([k, v]) => b[k] === v);
