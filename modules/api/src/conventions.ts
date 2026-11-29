/**
 * The contract's conventions (ADR 0034), checked in CI by lint:openapi: the
 * names, and the shared parts every operation uses (ADR 0002, 0011): lists
 * as { items, nextCursor } with limit and cursor, errors as the shared
 * problem+json responses, and dates, times, markets and currencies as the
 * shared schemas. Pure: takes the parsed contract and returns what breaks a rule.
 */

type Param = { name: string; in: string; schema?: { pattern?: string } };
type Json = Record<string, unknown>;
type Operation = { operationId?: string; tags?: string[]; parameters?: (Param | { $ref: string })[]; responses?: Record<string, Json> };
export interface ContractLike {
  paths: Record<string, Record<string, unknown>>;
  components?: { parameters?: Record<string, Param>; schemas?: Record<string, unknown>; responses?: Record<string, Json> };
}

/** The shared schemas a value type must use, instead of its own copy. */
const VALUE_TYPES: { schemas: string[]; matches: (s: Json) => boolean }[] = [
  { schemas: ['Date'], matches: (s) => s.format === 'date' },
  { schemas: ['DateTime'], matches: (s) => s.format === 'date-time' },
  { schemas: ['Market', 'Country'], matches: (s) => s.pattern === '^[A-Z]{2}$' },
  { schemas: ['Currency'], matches: (s) => s.pattern === '^[A-Z]{3}$' },
];

const METHODS = ['get', 'post', 'put', 'patch', 'delete'];
/** A literal path segment: lowercase words joined by hyphens. */
const SEGMENT = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const CAMEL = /^[a-z][a-zA-Z0-9]*$/;
/** Path parameters that are natural keys, not ids. */
export const NATURAL_KEYS = ['product', 'version', 'series', 'kind', 'code', 'seq', 'job', 'deadLetter', 'market', 'day'];
/** The roles a party has in a filter: `{role}PartyId`. */
export const PARTY_ROLES = ['owner', 'policyholder', 'recipient'];
/** Words that read badly as a resource; the replacement in parentheses. */
const BANNED_SEGMENTS: Record<string, string> = { ends: 'endings', 'sales-ends': 'sales-endings', lookup: 'a collection such as summaries' };

export interface ConventionProblem {
  /** 'METHOD /path' or the path. */
  where: string;
  rule: string;
  message: string;
}

/** Every break of the conventions in the contract. */
/** Ids that the insurer's systems give, not Petvold, and so have no prefix: a clinic's id comes with its token and its claims. */
const EXTERNAL_IDS = ['clinicId'];

export function conventionProblems(doc: ContractLike): ConventionProblem[] {
  const out: ConventionProblem[] = [];
  const add = (where: string, rule: string, message: string) => out.push({ where, rule, message });
  const operationIds = new Map<string, string>();
  const collections = new Set(Object.keys(doc.paths).map((p) => p.split('/')[2]!));

  for (const [path, item] of Object.entries(doc.paths)) {
    if (!path.startsWith('/v1/')) add(path, 'version', 'Every path starts with /v1/');
    const segments = path.split('/').slice(2);
    segments.forEach((s, i) => {
      if (s.startsWith('{')) {
        const name = s.slice(1, -1);
        if (!CAMEL.test(name)) add(path, 'path-parameter', `{${name}} is not camelCase`);
        if (!name.endsWith('Id') && !NATURAL_KEYS.includes(name)) add(path, 'path-parameter', `{${name}} is neither an id ({xId}) nor a known natural key`);
        return;
      }
      if (!SEGMENT.test(s)) add(path, 'segment', `'${s}' is not lowercase kebab-case`);
      if (BANNED_SEGMENTS[s] || s.endsWith('-lookup')) add(path, 'segment', `'${s}': use ${BANNED_SEGMENTS[s] ?? 'a collection, e.g. animal-summaries'}`);
      if (s.endsWith('-settings')) add(path, 'settings', `'${s}': settings live under /v1/settings/{name}`);
      if (s.endsWith('-searches') || (s === 'searches' && i === 0)) add(path, 'search', `'${s}': a search is POST /v1/{collection}/searches`);
      // A top-level collection is not nested under another resource: /policies/{policyId}/animals/{animalId}.
      if (i > 0 && collections.has(s) && segments[i + 1]?.startsWith('{')) add(path, 'nesting', `'${s}' is a top-level collection; do not nest it under ${segments[0]}`);
      // Right under a collection comes an id, or searches; a filter is a query parameter (settings group named settings).
      if (i === 1 && segments[0] !== 'settings' && s !== 'searches') add(path, 'filter', `'${s}' right under /${segments[0]}: use /${segments[0]}/{id} or a query parameter`);
    });

    const shared = ((item as { parameters?: Operation['parameters'] }).parameters ?? []) as NonNullable<Operation['parameters']>;
    for (const [method, raw] of Object.entries(item)) {
      if (!METHODS.includes(method)) continue;
      const op = raw as Operation;
      const where = `${method.toUpperCase()} ${path}`;
      if (!op.operationId || !CAMEL.test(op.operationId)) add(where, 'operation-id', 'operationId is missing or not camelCase');
      else if (operationIds.has(op.operationId)) add(where, 'operation-id', `operationId ${op.operationId} is also ${operationIds.get(op.operationId)}`);
      else operationIds.set(op.operationId, where);
      if (!op.tags?.length) add(where, 'tags', 'The operation has no tag');

      const last = segments.at(-1) ?? '';
      if (method === 'post' && segments.length >= 3 && segments.at(-2)!.startsWith('{') && !last.startsWith('{') && !last.endsWith('s')) {
        add(where, 'action', `'${last}': an action on a resource is a plural noun, e.g. cancellations`);
      }

      // Errors are the shared problem+json responses.
      for (const [code, r] of Object.entries(op.responses ?? {})) {
        if (Number(code) >= 400 && !('$ref' in r)) add(where, 'problem', `${code} is written out; use a shared response, e.g. #/components/responses/NotFound`);
      }
      // A list is { items, nextCursor? } with limit and cursor (ADR 0002).
      const list = ((op.responses?.['200']?.content as Json | undefined)?.['application/json'] as Json | undefined)?.schema as Json | undefined;
      const props = list?.properties as Record<string, Json> | undefined;
      if (method === 'get' && props?.items?.type === 'array') {
        const refs = [...shared, ...(op.parameters ?? [])].map((p) => ('$ref' in p ? p.$ref : ''));
        if (!refs.includes('#/components/parameters/Limit') || !refs.includes('#/components/parameters/Cursor')) add(where, 'list', 'A list takes the shared parameters Limit and Cursor');
        if (!props.nextCursor || !(list!.required as string[] | undefined)?.includes('items')) add(where, 'list', 'A list answers { items, nextCursor? } with items required');
      }

      for (const p0 of [...shared, ...(op.parameters ?? [])]) {
        const p = '$ref' in p0 ? doc.components?.parameters?.[p0.$ref.split('/').at(-1)!] : p0;
        if (!p) continue;
        if (p.in === 'path' && p.name.endsWith('Id') && !EXTERNAL_IDS.includes(p.name) && !/^\^[a-z]{2,4}_/.test(p.schema?.pattern ?? '')) {
          add(where, 'id-pattern', `{${p.name}} needs a pattern with its id prefix, e.g. '^pol_[A-Za-z0-9]+$'`);
        }
        if (p.in !== 'query') continue;
        if (!CAMEL.test(p.name)) add(where, 'query', `?${p.name} is not camelCase`);
        if (p.name === 'state') add(where, 'query', '?state: the filter on where something is in its life is status');
        if (p.name.endsWith('PartyId') && !PARTY_ROLES.includes(p.name.slice(0, -'PartyId'.length))) {
          add(where, 'query', `?${p.name}: a party filter is {role}PartyId with a role in ${PARTY_ROLES.join(', ')}`);
        }
      }
    }
  }

  for (const [name, r] of Object.entries(doc.components?.responses ?? {})) {
    const content = r.content as Json | undefined;
    if (!content) continue;
    const problem = (content['application/problem+json'] as Json | undefined)?.schema as Json | undefined;
    if (Object.keys(content).length !== 1 || problem?.$ref !== '#/components/schemas/Problem') add(`#/components/responses/${name}`, 'problem', 'A shared error response is application/problem+json with the Problem schema');
  }

  out.push(...valueTypeProblems(doc));
  return out;
}

/** Dates, times, markets and currencies that do not use the shared schemas, in either contract. */
export function valueTypeProblems(doc: { paths?: unknown; components?: unknown }): ConventionProblem[] {
  const out: ConventionProblem[] = [];
  const walk = (v: unknown, at: string) => {
    if (!v || typeof v !== 'object') return;
    if (Array.isArray(v)) return v.forEach((x, i) => walk(x, `${at}/${i}`));
    const s = v as Json;
    for (const t of VALUE_TYPES) {
      if (s.type === 'string' && t.matches(s) && !t.schemas.some((x) => at === `#/components/schemas/${x}`)) {
        out.push({ where: at, rule: 'value-type', message: `Use ${t.schemas.map((x) => `#/components/schemas/${x}`).join(' or ')}` });
      }
    }
    for (const [k, x] of Object.entries(s)) walk(x, `${at}/${k.replaceAll('/', '~1')}`);
  };
  walk(doc.paths, '#/paths');
  walk(doc.components, '#/components');
  return out;
}

/** The shared value types the events contract has, compared with the API's: the same type, pattern and format. */
export function sharedSchemaProblems(api: { components?: { schemas?: Record<string, unknown> } }, events: { components?: { schemas?: Record<string, unknown> } }): ConventionProblem[] {
  const shape = (s: unknown) => {
    const { description: _, ...rest } = (s ?? {}) as Json;
    return JSON.stringify(Object.fromEntries(Object.entries(rest).sort()));
  };
  return VALUE_TYPES.flatMap((t) => t.schemas)
    .filter((name) => events.components?.schemas?.[name] !== undefined)
    .filter((name) => shape(events.components!.schemas![name]) !== shape(api.components?.schemas?.[name]))
    .map((name) => ({ where: `asyncapi.yaml #/components/schemas/${name}`, rule: 'shared-schema', message: `Not the same as ${name} in openapi.yaml` }));
}

/**
 * Breaks known when the conventions were decided (ADR 0034), as 'rule where'.
 * They are fixed one by one; the check fails on a new break and on an entry
 * that no longer breaks anything, so the list only shrinks.
 */
export const KNOWN_DEVIATIONS: readonly string[] = [];

/** The breaks not in the known list, and the known entries that no longer break anything. */
export function conventionCheck(doc: ContractLike, known: readonly string[] = KNOWN_DEVIATIONS): { problems: ConventionProblem[]; fixed: string[] } {
  const all = conventionProblems(doc);
  const keys = new Set(all.map((p) => `${p.rule} ${p.where}`));
  return { problems: all.filter((p) => !known.includes(`${p.rule} ${p.where}`)), fixed: known.filter((k) => !keys.has(k)) };
}
