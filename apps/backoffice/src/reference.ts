/**
 * Species, breeds and sexes from the reference data (ADR 0022), with labels in
 * the user's language (the API answers by Accept-Language). Read once per
 * language and kept, since they change seldom.
 */
import type { Api } from './api/client.ts';
import { getLocale } from './i18n.ts';
import type { PriceFieldItem } from './price-field-logic.ts';

export interface RefItem {
  code: string;
  label: string;
  parent?: string;
}

export interface References {
  species: RefItem[];
  breeds: RefItem[];
  sexes: RefItem[];
}

const cache = new Map<string, Promise<References>>();

export function loadReferences(api: Api): Promise<References> {
  const lang = getLocale();
  let r = cache.get(lang);
  if (!r) {
    const kind = async (k: 'species' | 'breed' | 'sex') => {
      const { data } = await api.GET('/v1/reference-data/{kind}', { params: { path: { kind: k }, query: { active: 'true' } } });
      return (data?.items ?? []).map((i) => ({ code: i.code, label: i.label, ...(i.parent ? { parent: i.parent } : {}) }));
    };
    r = Promise.all([kind('species'), kind('breed'), kind('sex')]).then(([species, breeds, sexes]) => ({ species, breeds, sexes }));
    // A failure is not kept, so the next view tries again.
    r.catch(() => cache.delete(lang));
    cache.set(lang, r);
  }
  return r;
}

/** A code's label, or the code itself when it is unknown or inactive. */
export const labelOf = (items: RefItem[], code: string | undefined): string => (code ? (items.find((i) => i.code === code)?.label ?? code) : '–');

const fieldCache = new Map<string, Promise<PriceFieldItem[]>>();

/** The insurer's price fields (ADR 0045), inactive ones too, since stored values may have them. Kept per language. */
export function loadPriceFields(api: Api): Promise<PriceFieldItem[]> {
  const lang = getLocale();
  let r = fieldCache.get(lang);
  if (!r) {
    r = api
      .GET('/v1/reference-data/{kind}', { params: { path: { kind: 'price-field' } } })
      .then(({ data }) => (data?.items ?? []).map((i) => ({ code: i.code, label: i.label, active: i.active, ...(i.definition ? { definition: i.definition } : {}) })));
    r.catch(() => fieldCache.delete(lang));
    fieldCache.set(lang, r);
  }
  return r;
}

/** Forget the price fields, after one is changed. */
export const forgetPriceFields = (): void => (fieldCache.clear(), factCache.clear());

/** A fact a price may depend on (ADR 0045), with a price field's label. */
export interface PriceFactItem {
  key: string;
  type: 'integer' | 'boolean' | 'code' | 'date';
  label?: string;
}

const factCache = new Map<string, Promise<PriceFactItem[]>>();

/** The whole fact catalog, for the tariff and price terms forms. Kept per language. */
export function loadPriceFacts(api: Api): Promise<PriceFactItem[]> {
  const lang = getLocale();
  let r = factCache.get(lang);
  if (!r) {
    r = api.GET('/v1/price-facts', {}).then(({ data }) => (data?.items ?? []).map((i) => ({ key: i.key, type: i.type, ...(i.label ? { label: i.label } : {}) })));
    r.catch(() => factCache.delete(lang));
    factCache.set(lang, r);
  }
  return r;
}
