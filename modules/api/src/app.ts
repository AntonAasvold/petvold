import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { AccessError, AccessService, InMemoryRoleConfigStore } from '@petvold/access';
import { DecisioningService, InMemoryRuleSetStore, RuleSetError, seriesKindOf, toClaimsRules } from '@petvold/decisioning';
import { AnimalError, AnimalService, IDENTIFIER_TYPES, InMemoryAnimalStore, type AnimalRecord, type IdentifierType } from '@petvold/animals';
import {
  InMemoryPartyStore,
  InMemoryRetentionStore,
  PartyError,
  PartyService,
  RetentionService,
  publicView,
  type ErasureRequest,
  type PartyRecord,
} from '@petvold/parties';
import { ImportError, ImportsService, InMemoryImportsStore } from '@petvold/imports';
import { importParts } from './import-parts.ts';
import { InMemoryPolicyStore, offerPartyOf, PolicyError, PolicyService, type Application, type ApplicationStatus, type Offer, type OfferStatus, type PolicyGroup, type PolicyRecord, type Proposal } from '@petvold/policies';
import { CommunicationsError, CommunicationsService, InMemoryNoticeSettingsStore, InMemoryNoticeStore, NOTICE_TYPES, type NoticeType, type NoticeView } from '@petvold/communications';
import { BillingError, BillingService, InMemoryBillingStore, type Recovery } from '@petvold/billing';
import { InMemoryPaymentsStore, PaymentsError, PaymentsService, ProviderNotificationError } from '@petvold/payments';
import { AccountingError, AccountingService, InMemoryAccountingStore } from '@petvold/accounting';
import { InMemoryWebhookStore, SecretBox, WebhookError, WebhookService, type Subscription } from '@petvold/webhooks';
import { animalPort, billingPolicySource, billingProductSource, claimSource, claimsActivity, partySource, policySource, productPort } from './wiring.ts';
import { channelGives, factCatalog, priceTermsV2From, pricedFacts, simulatePrices, tariffCoverage, tariffV2From, type PriceTermsContent, type TariffContent } from '@petvold/pricing-core';
import { questionsFor, underwritingCoverage } from '@petvold/underwriting-core';
import { marketDate } from '@petvold/common';
import { InMemorySchedulingStore, JobError, Scheduler, nextDailyRun } from '@petvold/scheduling';
import { defaultJobs, jobRunners, type JobRunner } from './jobs.ts';
import type { Relay } from './relay.ts';
import {
  CatalogError,
  CatalogService,
  InMemoryProductStore,
  InMemoryReferenceDataStore,
  labelFor,
  priceFieldsFrom,
  ProductService,
  productVersionId,
  vetCareTermsFor,
  type ProductVersion,
  type ReferenceItem,
} from '@petvold/catalog';
import { CALCULATION_MODELS, simulate } from '@petvold/claims-core';
import { CLAIM_STATES, type Claim, type ClaimState, type ClaimsService, type Clock } from '@petvold/claims-core';
import { DomainError } from '@petvold/claims-core';
import { formatErrors, openapiText, operationPermissions, validatorFor, type FieldError } from './contract.ts';
import { routePath } from 'hono/route';
import {
  amountLimitsOf,
  assertRoleDefinitions,
  coversClaim,
  coversPolicy,
  DEFAULT_ROLES,
  isOperationPermission,
  isPermission,
  SIGNED_IN,
  permissionsOf,
  scopeOf,
  withCustomerPolicies,
  maySeeAndWrite,
  type Permission,
  type RoleDefinitions,
  type Scope,
  type ScopeAttributes,
} from './permissions.ts';
import { DocumentError, DocumentService, InMemoryBlobStore, InMemoryDocumentStore, MAX_UPLOAD_BYTES, sha256, type StoredDocument } from '@petvold/documents';
import { makeNoticePdf } from './notice-pdf.ts';
import { makeOfferPdf } from './offer-pdf.ts';
import { eraseOfferWithDocuments, offerRetention } from './offer-erasure.ts';
import { localizeDeep, localizeExplanation, pickLocale, renderRule, type Locale } from './messages.ts';

/**
 * Who is calling. Comes from a JWT in production (e.g. the insurer's identity
 * provider, or OAuth for clinics). The scope attributes (markets, clinicId,
 * policyIds) limit which claims the caller may see (ADR 0016).
 */
export interface Principal extends ScopeAttributes {
  /**
   * Who acts: the token's subject, or customer:<partyId> for a caller bound to
   * a customer (ADR 0048). Stored as the one who did what was done.
   */
  subject: string;
  /** For a caller bound to a customer: the token's own subject, the portal or app the customer used. */
  via?: string;
  /** Role names from the token. Mapped to permissions with the installation's `roles`. */
  roles: string[];
}

export interface Authenticator {
  authenticate(bearerToken: string | undefined): Promise<Principal | null>;
}

/** Stores responses per idempotency key. A Postgres table in production. */
export interface IdempotencyStore {
  get(key: string): Promise<{ fingerprint: string; status: number; body: unknown } | null>;
  put(key: string, value: { fingerprint: string; status: number; body: unknown }): Promise<void>;
}

export class InMemoryIdempotencyStore implements IdempotencyStore {
  private m = new Map<string, { fingerprint: string; status: number; body: unknown }>();
  async get(k: string) {
    return this.m.get(k) ?? null;
  }
  async put(k: string, v: { fingerprint: string; status: number; body: unknown }) {
    this.m.set(k, v);
  }
}

export interface AppDeps {
  service: ClaimsService;
  auth: Authenticator;
  idempotency: IdempotencyStore;
  clock: Clock;
  /**
   * The role settings, versioned and changeable through the API (ADR 0020).
   * Omitted: kept in memory, starting from `roles`.
   */
  access?: AccessService<RoleDefinitions>;
  /** Rule sets (ADR 0021). Omitted: kept in memory. Give the same instance to the claims engine's RulesPort. */
  decisioning?: DecisioningService;
  /** The product catalog, for now its reference data (ADR 0022). Omitted: kept in memory. */
  catalog?: CatalogService;
  /**
   * Products and product versions (ADR 0023). Omitted: kept in memory, checking
   * species against `catalog` and rule series against `decisioning`.
   * Give the same instance to the claims engine's RulesPort.
   */
  products?: ProductService;
  /** The animal register (ADR 0024). Omitted: kept in memory, with reference data from `catalog`. */
  animals?: AnimalService;
  /** Parties: persons and organizations (ADR 0026). Omitted: kept in memory. */
  parties?: PartyService;
  /**
   * Retention settings and runs (ADR 0028). Omitted: settings in memory, with the
   * animal register as the only source of activity.
   */
  retention?: RetentionService;
  /**
   * Policies (ADR 0029). Omitted: kept in memory, with products, animals and
   * parties from the services above. Give the same instance to the claims
   * engine as its PolicyPort.
   */
  policies?: PolicyService;
  /**
   * Notices to the customer (ADR 0032). Omitted: kept in memory, reading the
   * services above. The installation's relay feeds it the policy events.
   */
  communications?: CommunicationsService;
  /** Webhook subscriptions (ADR 0033). Omitted: kept in memory; nothing feeds or sends them without the installation's relay and worker. */
  webhooks?: WebhookService;
  /** Documents (ADR 0038). Omitted: kept in memory, with a random signing key and links on http://localhost. */
  documents?: DocumentService;
  /** Billing (ADR 0040). Omitted: kept in memory; the installation's relay feeds it the policy events. */
  billing?: BillingService;
  /** Payments (ADR 0017, 0040). Omitted: kept in memory with no payment providers. */
  payments?: PaymentsService;
  /** Accounting (ADR 0040). Omitted: kept in memory; the installation's relay feeds it. */
  accounting?: AccountingService;
  /** Import of an existing book (ADR 0049). Defaults to one in memory. */
  imports?: ImportsService;
  /** Runs (ADR 0037). Omitted: the four jobs over these services, with history in memory. */
  scheduler?: Scheduler;
  /** The relay, to send a dead letter again (ADR 0037). Omitted: the dead letter is only removed from the store. */
  relay?: Pick<Relay, 'retryDeadLetter' | 'status'>;
  /** Version 1 of the role settings when `access` is omitted (ADR 0016). Defaults to DEFAULT_ROLES. */
  roles?: RoleDefinitions;
  /**
   * Origins of browser applications allowed to call the API (CORS), e.g.
   * ['https://portal.example.test']. Exact origins only; omitted or empty: none.
   */
  corsOrigins?: readonly string[];
  /**
   * The acr values a caller bound to a customer must have signed in with to
   * change anything (ADR 0048), e.g. BankID's. Omitted or empty: no check.
   */
  customerWriteAcr?: readonly string[];
}

/**
 * Allowed CORS origins from PETVOLD_CORS_ORIGINS (comma-separated). Each must be
 * an origin (scheme, host and optional port) and never '*': the API is called
 * with a bearer token, so every browser application is named.
 */
/**
 * The acr values a customer must have signed in with to write (ADR 0048), from
 * PETVOLD_CUSTOMER_WRITE_ACR (comma-separated). Omitted or empty: no check.
 */
export function customerWriteAcrFromEnv(env: Record<string, string | undefined>): string[] {
  return (env.PETVOLD_CUSTOMER_WRITE_ACR ?? '').split(',').map((v) => v.trim()).filter(Boolean);
}

export function corsOriginsFromEnv(env: Record<string, string | undefined>, fallback: readonly string[] = []): string[] {
  const raw = env.PETVOLD_CORS_ORIGINS;
  if (raw === undefined) return [...fallback];
  const origins = raw.split(',').map((o) => o.trim()).filter(Boolean);
  for (const o of origins) {
    let ok = false;
    try {
      const u = new URL(o);
      ok = (u.protocol === 'https:' || u.protocol === 'http:') && u.origin === o;
    } catch {
      ok = false;
    }
    if (!ok) throw new Error(`PETVOLD_CORS_ORIGINS: ${o} is not an origin such as https://portal.example.test`);
  }
  return origins;
}

type Env = { Variables: { principal: Principal; scope: Scope; roles: RoleDefinitions } };

const PROBLEM = 'application/problem+json';

/** The claim operations under claims:register that a customer may call on a policy it holds now (ADR 0048), and corrections, which it may not. */
const CUSTOMER_CLAIM_WRITES = /\/v1\/claims\/[^/]+\/(withdrawals|attachments|documents|corrections|information-requests\/[^/]+\/answers)$/;

/** The problem type when a customer must sign in more strongly to write (ADR 0048). */
export const STEP_UP = 'https://errors.petvold.dev/step-up';
/** All the files of one import run together (ADR 0049). A larger book is split into several runs. */
const MAX_IMPORT_BYTES = 50 * 1024 * 1024;

function problem(c: Context, status: 400 | 401 | 403 | 404 | 409 | 410 | 413 | 422 | 500, title: string, detail?: string, errors?: FieldError[]) {
  return c.body(
    JSON.stringify({ type: `https://errors.petvold.dev/${status}`, title, status, ...(detail ? { detail } : {}), ...(errors ? { errors } : {}) }),
    status,
    { 'content-type': PROBLEM },
  );
}

async function readJson(c: Context, schema: string): Promise<{ ok: true; body: any } | { ok: false; res: Response }> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return { ok: false, res: problem(c, 422, 'Invalid JSON') };
  }
  const v = validatorFor(schema);
  if (!v(body)) return { ok: false, res: problem(c, 422, 'The request does not follow the contract', undefined, formatErrors(v.errors)) };
  return { ok: true, body };
}

/** JSON response with rule texts in the language the caller asked for. */
/**
 * One page of a list (ADR 0002): `limit` (1-200, default 50) and an opaque
 * `cursor` from the previous page's `nextCursor`. The cursor is the position in
 * the list for now; stores can move to keyset paging without changing the contract.
 */
export function pageOf<T>(c: Context, items: T[]): { items: T[]; nextCursor?: string } | { error: string } {
  const rawLimit = c.req.query('limit');
  const limit = rawLimit === undefined ? 50 : Number(rawLimit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) return { error: 'limit must be a whole number 1-200' };
  let offset = 0;
  const cursor = c.req.query('cursor');
  if (cursor !== undefined) {
    try {
      const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { o?: unknown };
      if (!Number.isInteger(parsed.o) || (parsed.o as number) < 0) throw new Error('bad');
      offset = parsed.o as number;
    } catch {
      return { error: 'cursor is not one this API gave' };
    }
  }
  const page = items.slice(offset, offset + limit);
  const next = offset + limit < items.length ? Buffer.from(JSON.stringify({ o: offset + limit })).toString('base64url') : undefined;
  return { items: page, ...(next ? { nextCursor: next } : {}) };
}

/** Sends one page of a list, or 422 for a bad limit or cursor. */
function sendPage<T>(c: Context, items: T[]) {
  const page = pageOf(c, items);
  if ('error' in page) return problem(c, 422, page.error);
  return send(c, page);
}

function send(c: Context, body: unknown, status = 200) {
  const locale = pickLocale(c.req.header('accept-language'));
  return c.body(JSON.stringify(localizeDeep(body, locale)), status as 200, {
    'content-type': 'application/json',
    'content-language': locale,
    vary: 'Accept-Language',
  });
}

/** A bank file is at most 10 MB: a day's camt.054 for a large insurer is far less. */
const MAX_PAYMENT_FILE_BYTES = 10 * 1024 * 1024;

/**
 * The HTTP layer. Thin on purpose: validate against the contract, authenticate,
 * handle idempotency, call the service and translate domain errors to problem+json.
 */
export function createApp(d: AppDeps) {
  assertRoleDefinitions(d.roles ?? DEFAULT_ROLES);
  const access =
    d.access ??
    new AccessService<RoleDefinitions>({
      store: new InMemoryRoleConfigStore(),
      clock: d.clock,
      validate: assertRoleDefinitions,
      defaults: d.roles ?? DEFAULT_ROLES,
    });
  const contractPermissions = operationPermissions();
  const app = new Hono<Env>();

  // CORS before authentication, so that a preflight (OPTIONS) is answered without a token.
  if (d.corsOrigins?.length) {
    const allowed = new Set(d.corsOrigins);
    app.use(
      '*',
      cors({
        origin: (origin) => (allowed.has(origin) ? origin : null),
        allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
        allowHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key', 'Accept-Language'],
        exposeHeaders: ['Content-Language'],
        maxAge: 600,
      }),
    );
  }

  app.get('/openapi.yaml', (c) => c.body(openapiText, 200, { 'content-type': 'application/yaml' }));
  app.get('/health', (c) => c.json({ ok: true }));

  app.use('/v1/*', async (c, next) => {
    const header = c.req.header('authorization');
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    const principal = await d.auth.authenticate(token);
    if (!principal) return problem(c, 401, 'Not authenticated');
    c.set('principal', principal);

    // The permission comes from the contract for the matched operation (ADR 0016).
    // No matched operation: fall through to 404.
    const route = routePath(c, -1);
    if (route !== '/v1/*') {
      // The settings in force now: a change through the API applies at once (ADR 0020).
      const roles = (await access.current()).roles;
      c.set('roles', roles);
      const permission = contractPermissions.get(operationKey(c.req.method, route));
      const allowed = permission === SIGNED_IN || (isPermission(permission) && permissionsOf(principal.roles, roles).has(permission));
      if (!allowed) {
        return problem(c, 403, 'Not permitted', isPermission(permission) ? `Requires the permission ${permission}` : undefined);
      }
      let scope = scopeOf(principal.roles, principal, roles);
      if ('error' in scope) return problem(c, 403, 'Not permitted', scope.error);
      if (scope.partyId) {
        // Bound to a customer (ADR 0048): Petvold finds the customer's policies,
        // and the customer, not the portal, is the one who acts.
        scope = withCustomerPolicies(scope, await policies.customerPolicies(scope.partyId, d.clock.now()));
        c.set('principal', { ...principal, subject: `customer:${scope.partyId}`, via: principal.subject });
        const write = c.req.method !== 'GET' && c.req.method !== 'HEAD';
        if (write && d.customerWriteAcr?.length && !(principal.acr && d.customerWriteAcr.includes(principal.acr))) {
          return c.body(
            JSON.stringify({ type: STEP_UP, title: 'Stronger sign-in required', status: 403, detail: 'Sign in again with a stronger method to change anything' }),
            403,
            { 'content-type': PROBLEM },
          );
        }
      }
      c.set('scope', scope);
    }
    await next();
  });

  // A claim outside the caller's scope answers exactly like a claim that does
  // not exist, so its existence is not revealed (ADR 0016, OWASP API1).
  app.use('/v1/claims/:claimId/*', async (c, next) => {
    const scope = c.get('scope');
    if (scope) {
      const id = c.req.param('claimId');
      const claim = await d.service.getClaim(id).catch((e: unknown) => {
        if (e instanceof DomainError && e.code === 'not_found') return null;
        throw e;
      });
      if (claim && !coversClaim(scope, claim)) return problem(c, 404, `Claim ${id} does not exist`);
      // A customer (ADR 0048) changes a claim only on a policy it holds now, and
      // never corrects one: a correction can reopen a decision (ADR 0036).
      if (claim && scope.partyId && c.req.method === 'POST' && CUSTOMER_CLAIM_WRITES.test(c.req.path)) {
        if (/\/corrections$/.test(c.req.path)) return problem(c, 403, 'Not permitted', 'A customer cannot correct a claim; customer service can');
        if (!maySeeAndWrite(scope, claim.market, claim.policyId)) return problem(c, 403, 'Not permitted', 'The customer does not hold the policy now');
      }
    }
    await next();
  });

  /** Runs a creating operation exactly once per Idempotency-Key. */
  async function idempotent(c: Context<Env>, body: unknown, run: () => Promise<{ status: number; body: unknown }>) {
    const key = c.req.header('idempotency-key');
    if (!key || key.length < 8 || key.length > 128) {
      return problem(c, 422, 'Idempotency-Key is missing or has the wrong length (8–128 characters)');
    }
    const scoped = `${c.get('principal').subject}:${c.req.method}:${c.req.path}:${key}`;
    const fingerprint = JSON.stringify(body);
    const prior = await d.idempotency.get(scoped);
    if (prior) {
      if (prior.fingerprint !== fingerprint) return problem(c, 422, 'Idempotency-Key reused with a different request');
      return prior.status === 204 ? c.body(null, 204) : send(c, prior.body, prior.status);
    }
    const result = await run();
    await d.idempotency.put(scoped, { fingerprint, ...result });
    return result.status === 204 ? c.body(null, 204) : send(c, result.body, result.status);
  }

  // Claims for lists and work queues, within the caller's scope: markets, and a
  // clinic's own claims or the bound policies' claims.
  app.get('/v1/claims', async (c) => {
    const status = c.req.query('status');
    if (status !== undefined && !CLAIM_STATES.includes(status as ClaimState)) {
      return problem(c, 422, `status is one of ${CLAIM_STATES.join(', ')}`);
    }
    const scope = c.get('scope');
    const q = (k: string) => c.req.query(k);
    const found = await d.service.listClaims({
      ...(status ? { state: status as ClaimState } : {}),
      ...(q('policyId') ? { policyId: q('policyId')! } : {}),
      ...(q('animalId') ? { animalId: q('animalId')! } : {}),
      ...(q('claimNo') ? { claimNo: q('claimNo')! } : {}),
      ...(q('market') ? { market: q('market')! } : {}),
      ...(scope.clinicId ? { clinicId: scope.clinicId } : {}),
    });
    // The work queue a claim is in is its status (ADR 0034).
    return sendPage(c, found.filter((x) => coversClaim(scope, x)).map(({ state, ...x }) => ({ ...x, status: state })));
  });

  // Claims settled in the old system (ADR 0049): history, not decisions. A clinic did not send them.
  app.get('/v1/claim-history', async (c) => {
    const animalId = c.req.query('animalId');
    const policyId = c.req.query('policyId');
    if (!animalId && !policyId) return problem(c, 422, 'animalId or policyId is required');
    const scope = c.get('scope');
    if (scope.clinicId) return sendPage(c, []);
    const found = await d.service.claimHistory({ ...(animalId ? { animalId } : {}), ...(policyId ? { policyId } : {}) });
    return sendPage(c, found.filter((h) => coversClaim(scope, h)));
  });

  app.post('/v1/claims', async (c) => {
    const r = await readJson(c, 'ClaimInput');
    if (!r.ok) return r.res;
    const scope = c.get('scope');
    if (!maySeeAndWrite(scope, r.body.market, r.body.policyId)) return problem(c, 403, 'Not permitted', 'The claim is outside the caller\'s scope');
    return idempotent(c, r.body, async () => {
      // A customer's claim always comes through the customer channel (ADR 0048).
      const claim: Claim = { ...r.body, ...(scope.clinicId ? { clinicId: scope.clinicId } : {}), ...(scope.partyId ? { channel: 'customer' as const } : {}), receivedAt: d.clock.now() };
      const result = await d.service.registerClaim(claim);
      return { status: 201, body: result };
    });
  });

  app.get('/v1/claims/:claimId', async (c) => send(c, await d.service.getClaim(c.req.param('claimId'))));

  app.get('/v1/claims/:claimId/assessment', async (c) => {
    const knownAt = c.req.query('knownAt');
    if (knownAt !== undefined && Number.isNaN(Date.parse(knownAt))) return problem(c, 422, 'knownAt is not a valid point in time');
    return send(c, await d.service.assessWithRouting(c.req.param('claimId'), knownAt));
  });

  app.get('/v1/claims/:claimId/decisions', async (c) => sendPage(c, await d.service.getDecisions(c.req.param('claimId'))));

  app.post('/v1/claims/:claimId/decisions', async (c) => {
    const p = c.get('principal');
    const r = await readJson(c, 'DecideRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => {
      const mayOverride = permissionsOf(p.roles, c.get('roles')).has('claims:override');
      const decisionLimits = amountLimitsOf(p.roles, c.get('roles'), 'decide');
      const result = await d.service.decide(c.req.param('claimId'), { ...r.body, decidedBy: p.subject, mayOverride, decisionLimits });
      // 201: decided. 202: above the handler's limit, proposed for approval (ADR 0019).
      return result.decision ? { status: 201, body: result.decision } : { status: 202, body: result.proposal };
    });
  });

  app.get('/v1/claims/:claimId/proposals', async (c) => sendPage(c, await d.service.getProposals(c.req.param('claimId'))));

  app.post('/v1/claims/:claimId/proposals/:proposalId/approvals', async (c) => {
    const p = c.get('principal');
    const r = await readJson(c, 'ApproveRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => {
      const approvalLimits = amountLimitsOf(p.roles, c.get('roles'), 'approve');
      const decision = await d.service.approveProposal(c.req.param('claimId'), c.req.param('proposalId'), { approvedBy: p.subject, approvalLimits });
      return { status: 201, body: decision };
    });
  });

  app.post('/v1/claims/:claimId/withdrawals', async (c) => {
    const p = c.get('principal');
    const r = await readJson(c, 'WithdrawClaimRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: await d.service.withdraw(c.req.param('claimId'), r.body, p.subject) }));
  });

  app.post('/v1/claims/:claimId/dismissals', async (c) => {
    const p = c.get('principal');
    const r = await readJson(c, 'DismissClaimRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: await d.service.dismiss(c.req.param('claimId'), r.body, p.subject) }));
  });

  // Corrections (ADR 0036): a new revision of the claim's details.
  app.post('/v1/claims/:claimId/corrections', async (c) => {
    const p = c.get('principal');
    const r = await readJson(c, 'CorrectClaimRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: await d.service.correctClaim(c.req.param('claimId'), r.body, p.subject) }));
  });

  // Attachments (ADR 0036): references to the insurer's archive.
  app.get('/v1/claims/:claimId/attachments', async (c) => sendPage(c, await d.service.getAttachments(c.req.param('claimId'))));

  app.post('/v1/claims/:claimId/attachments', async (c) => {
    const p = c.get('principal');
    const r = await readJson(c, 'AttachmentInput');
    if (!r.ok) return r.res;
    // A file in Petvold's archive (ADR 0038): the document must be on this claim and match.
    const inArchive = /^urn:petvold:doc:(doc_[A-Za-z0-9_]+)$/.exec(r.body.url);
    if (inArchive) {
      const doc = await documents.get(inArchive[1]!).catch(() => null);
      if (!doc || doc.owner.claimId !== c.req.param('claimId')) return problem(c, 422, `Document ${inArchive[1]} is not on the claim`);
      if (doc.sha256 !== r.body.sha256 || doc.size !== r.body.size || doc.mediaType !== String(r.body.mediaType).toLowerCase()) {
        return problem(c, 422, `The attachment does not match document ${doc.id}: sha256, size and mediaType come from the document`);
      }
    }
    return idempotent(c, r.body, async () => ({ status: 201, body: await d.service.addAttachment(c.req.param('claimId'), r.body, p.subject) }));
  });

  app.get('/v1/claims/:claimId/revisions', async (c) => sendPage(c, await d.service.getRevisions(c.req.param('claimId'))));

  // Requests for information (ADR 0036): the claim waits for the customer or the clinic.
  app.get('/v1/claims/:claimId/information-requests', async (c) => sendPage(c, await d.service.getInformationRequests(c.req.param('claimId'))));

  app.post('/v1/claims/:claimId/information-requests', async (c) => {
    const p = c.get('principal');
    const r = await readJson(c, 'InformationRequestInput');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: await d.service.requestInformation(c.req.param('claimId'), r.body, p.subject) }));
  });

  app.post('/v1/claims/:claimId/information-requests/:requestId/answers', async (c) => {
    const p = c.get('principal');
    const r = await readJson(c, 'InformationAnswerInput');
    if (!r.ok) return r.res;
    if (c.get('scope').partyId) {
      // A customer answers only what was asked of the customer (ADR 0048).
      const asked = (await d.service.getInformationRequests(c.req.param('claimId'))).find((x) => x.id === c.req.param('requestId'));
      if (asked && asked.recipient !== 'customer') return problem(c, 403, 'Not permitted', 'The request was sent to the clinic');
    }
    return idempotent(c, r.body, async () => ({
      status: 201,
      body: await d.service.answerInformationRequest(c.req.param('claimId'), c.req.param('requestId'), r.body, p.subject),
    }));
  });

  app.post('/v1/claims/:claimId/information-requests/:requestId/cancellations', async (c) => {
    const p = c.get('principal');
    const r = await readJson(c, 'CancelInformationRequestInput');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({
      status: 201,
      body: await d.service.cancelInformationRequest(c.req.param('claimId'), c.req.param('requestId'), r.body, p.subject),
    }));
  });

  app.post('/v1/claims/:claimId/proposals/:proposalId/returns', async (c) => {
    const p = c.get('principal');
    const r = await readJson(c, 'ReturnProposalRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => {
      const proposal = await d.service.returnProposal(c.req.param('claimId'), c.req.param('proposalId'), { returnedBy: p.subject, reason: r.body.reason });
      return { status: 200, body: proposal };
    });
  });

  app.post('/v1/claims/:claimId/decisions/:seq/replays', async (c) => {
    const seq = parseSeq(c.req.param('seq'));
    if (!seq) return problem(c, 422, 'seq must be a positive integer');
    return send(c, await d.service.replayDecision(c.req.param('claimId'), seq));
  });

  app.get('/v1/claims/:claimId/decisions/:seq/explanation', async (c) => {
    const seq = parseSeq(c.req.param('seq'));
    if (!seq) return problem(c, 422, 'seq must be a positive integer');
    const explanation = await d.service.explainDecision(c.req.param('claimId'), seq);
    const locale = pickLocale(c.req.header('accept-language'));
    // Unpaid premium offset against this decision's payout (ADR 0040, punkt 8), from billing.
    const offsets = (await billing.payoutOffsets({ claimId: explanation.claimId }))
      .filter((o) => o.decisionId === explanation.decisionId)
      .map((o) => {
        const invoices = o.invoices.map((i) => ({ invoiceNo: i.invoiceNo, amount: i.amount }));
        const message = renderRule(
          { reason: 'payout.offset', params: { invoices: invoices.map((i) => i.invoiceNo).join(', '), amount: o.amount, payoutAmount: o.payoutAmount, currency: o.currency } },
          locale,
        );
        return { offsetId: o.id, payoutAmount: o.payoutAmount, amount: o.amount, currency: o.currency, invoices, message };
      });
    return send(c, { ...localizeExplanation(explanation, locale), ...(offsets.length ? { offsets } : {}) });
  });

  app.post('/v1/claims/:claimId/decisions/:seq/review-requests', async (c) => {
    const p = c.get('principal');
    const seq = parseSeq(c.req.param('seq'));
    if (!seq) return problem(c, 422, 'seq must be a positive integer');
    const r = await readJson(c, 'ReviewRequestInput');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => {
      const request = await d.service.requestReview(c.req.param('claimId'), seq, { ...r.body, requestedBy: p.subject });
      return { status: 201, body: request };
    });
  });

  app.get('/v1/claims/:claimId/review-requests', async (c) => sendPage(c, await d.service.getReviewRequests(c.req.param('claimId'))));

  app.post('/v1/claims/:claimId/reassessments', async (c) => {
    const p = c.get('principal');
    const r = await readJson(c, 'ReassessRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => {
      const decision = await d.service.reassess(c.req.param('claimId'), p.subject, r.body.reason);
      return decision ? { status: 201, body: decision } : { status: 204, body: null };
    });
  });

  app.post('/v1/claim-previews', async (c) => {
    const r = await readJson(c, 'ClaimInput');
    if (!r.ok) return r.res;
    const scope = c.get('scope');
    if (!coversPolicy(scope, r.body.market, r.body.policyId)) return problem(c, 403, 'Not permitted', 'The claim is outside the caller\'s scope');
    const draft: Claim = { ...r.body, ...(scope.clinicId ? { clinicId: scope.clinicId } : {}), receivedAt: d.clock.now() };
    return send(c, await d.service.preview(draft));
  });

  app.get('/v1/policies/:policyId/limits', async (c) => {
    const onDate = c.req.query('onDate');
    if (!onDate) return problem(c, 422, 'onDate is required');
    // A clinic is not tied to policies, so it cannot look up limits by policy id.
    const scope = c.get('scope');
    const notFound = () => problem(c, 404, 'No vet care cover in force for the animal on that date');
    if (scope.clinicId || (scope.policyIds && !scope.policyIds.has(c.req.param('policyId')))) return notFound();
    const limits = await d.service.getLimits(c.req.param('policyId'), onDate);
    if (!coversPolicy(scope, limits.market, limits.policyId)) return notFound();
    return send(c, limits);
  });

  const decisioning =
    d.decisioning ?? new DecisioningService({ store: new InMemoryRuleSetStore(), clock: d.clock, calculationModels: Object.keys(CALCULATION_MODELS) });
  const ruleSet = '/v1/rule-sets/:series/versions/:version';
  const version = (c: Context) => parseSeq(c.req.param('version') ?? '');

  app.get('/v1/rule-sets', async (c) => sendPage(c, await decisioning.allSeries()));

  app.get('/v1/rule-sets/:series/versions', async (c) => sendPage(c, await decisioning.list(c.req.param('series'))));

  app.post('/v1/rule-sets/:series/versions', async (c) => {
    const r = await readJson(c, 'RuleSetDraft');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({
      status: 201,
      body: await decisioning.createDraft(c.req.param('series'), r.body, c.get('principal').subject),
    }));
  });

  app.get(ruleSet, async (c) => {
    const v = version(c);
    if (!v) return problem(c, 422, 'version must be a positive integer');
    return send(c, await decisioning.get(c.req.param('series'), v));
  });

  // A tariff.v1 or price-terms.v1 as the equivalent v2 (ADR 0045), for a new
  // draft to start from. Nothing is stored.
  app.get(`${ruleSet}/v2-content`, async (c) => {
    const v = version(c);
    if (!v) return problem(c, 422, 'version must be a positive integer');
    const found = await decisioning.get(c.req.param('series'), v);
    if (found.calculationModel === 'tariff.v1') return send(c, { calculationModel: 'tariff.v2', content: tariffV2From(found.content as unknown as TariffContent) });
    if (found.calculationModel === 'price-terms.v1') return send(c, { calculationModel: 'price-terms.v2', content: priceTermsV2From(found.content as unknown as PriceTermsContent) });
    return problem(c, 422, `Only tariff.v1 and price-terms.v1 have a v2; this version is ${found.calculationModel}`);
  });

  app.put(ruleSet, async (c) => {
    const v = version(c);
    if (!v) return problem(c, 422, 'version must be a positive integer');
    const r = await readJson(c, 'RuleSetDraft');
    if (!r.ok) return r.res;
    return send(c, await decisioning.updateDraft(c.req.param('series'), v, r.body));
  });

  /** A lifecycle step: POST with an Idempotency-Key and a body following `schema`. */
  const step = (path: string, schema: string, run: (series: string, v: number, by: string, body: any) => Promise<unknown>) =>
    app.post(`${ruleSet}/${path}`, async (c) => {
      const v = version(c);
      if (!v) return problem(c, 422, 'version must be a positive integer');
      const r = await readJson(c, schema);
      if (!r.ok) return r.res;
      return idempotent(c, r.body, async () => ({ status: 200, body: await run(c.req.param('series'), v, c.get('principal').subject, r.body) }));
    });
  // Simulation (ADR 0018): the version's rules against stored decisions from the
  // same series, within the caller's scope. Nothing is stored.
  app.post(`${ruleSet}/simulations`, async (c) => {
    const v = version(c);
    if (!v) return problem(c, 422, 'version must be a positive integer');
    const r = await readJson(c, 'SimulationRequest');
    if (!r.ok) return r.res;
    const series = c.req.param('series');
    const target = await decisioning.get(series, v);
    const kind = seriesKindOf(target.calculationModel);
    const scope = c.get('scope');
    if (kind === 'tariff' || kind === 'price-terms') {
      // Prices stored on terms and changes from a day in the period (ADR 0030),
      // within the caller's scope; the other kind stays at the version each had.
      const { from, to } = { from: firstDayFrom(r.body.from), to: firstDayFrom(r.body.to) };
      const stored = scope.clinicId ? [] : (await policies.pricesForSimulation(from, to)).filter((x) => coversPolicy(scope, x.market, x.policyId));
      const refs = new Map(stored.flatMap((x) => [x.result.tariff, x.result.priceTerms]).filter((ref) => !!ref).map((ref) => [`${ref!.series}@${ref!.version}`, ref!]));
      const versions = new Map(await Promise.all([...refs].map(async ([k, ref]) => [k, (await decisioning.get(ref.series, ref.version)).content] as const)));
      return send(
        c,
        simulatePrices(stored, { kind, series, version: v, calculationModel: target.calculationModel, content: target.content as never }, versions as never),
      );
    }
    if (kind !== 'claims-rules') return problem(c, 422, 'Underwriting rules cannot be simulated against stored decisions yet (ADR 0031)');
    const stored = (await d.service.decisionsForSimulation(r.body.from, r.body.to)).filter(
      (x) => x.evidence.input.rules.rulesVersion.startsWith(`${series}@`) && coversClaim(scope, x.evidence.input.claim),
    );
    return send(c, { kind: 'claims', ...simulate(stored, toClaimsRules(target), target.calculationModel) });
  });

  step('submissions', 'EmptyRequest', (s, v, by) => decisioning.submit(s, v, by));
  step('returns', 'ReasonRequest', (s, v, _by, b) => decisioning.returnToDraft(s, v, b.reason));
  step('publications', 'EmptyRequest', (s, v, by) => decisioning.publish(s, v, by));
  step('retirements', 'ReasonRequest', (s, v, by, b) => decisioning.retire(s, v, by, b.reason));

  // Reference data (ADR 0022). `label` is resolved from Accept-Language; `labels` has every language.
  const catalog = d.catalog ?? new CatalogService({ references: new InMemoryReferenceDataStore(), clock: d.clock });
  const withLabel = (c: Context, i: ReferenceItem) => ({ ...i, label: labelFor(i.labels, c.req.header('accept-language')) });
  const priceFieldsOf = (cat: CatalogService) => priceFieldsFrom({ list: (kind) => cat.listReferences(kind) });
  const reference = '/v1/reference-data/:kind/:code';

  app.get('/v1/reference-data/:kind', async (c) => {
    const active = c.req.query('active');
    if (active !== undefined && active !== 'true' && active !== 'false') return problem(c, 422, 'active must be true or false');
    const parent = c.req.query('parent');
    const items = await catalog.listReferences(c.req.param('kind'), {
      ...(parent !== undefined ? { parent } : {}),
      ...(active !== undefined ? { active: active === 'true' } : {}),
    });
    return sendPage(c, items.map((i) => withLabel(c, i)));
  });

  app.get(reference, async (c) => send(c, withLabel(c, await catalog.getReference(c.req.param('kind'), c.req.param('code')))));

  app.get(`${reference}/revisions`, async (c) => {
    const items = await catalog.referenceHistory(c.req.param('kind'), c.req.param('code'));
    return sendPage(c, items.map((i) => withLabel(c, i)));
  });

  app.put(reference, async (c) => {
    const r = await readJson(c, 'ReferenceItemChange');
    if (!r.ok) return r.res;
    const { item, created } = await catalog.putReference(c.req.param('kind'), c.req.param('code'), r.body, c.get('principal').subject);
    return send(c, withLabel(c, item), created ? 201 : 200);
  });

  // The fact catalog (ADR 0045): what a price may depend on, the built-in facts and the price fields.
  // With a product version and a start date: only what its tariff and price terms read then.
  app.get('/v1/price-facts', async (c) => {
    const productVersion = c.req.query('productVersion');
    const startDate = c.req.query('startDate');
    let read: string[] | null = null;
    if (productVersion !== undefined || startDate !== undefined) {
      const at = productVersion?.lastIndexOf('@') ?? -1;
      if (!productVersion || at < 1 || !startDate || !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
        return problem(c, 422, 'productVersion (product@version) and startDate (YYYY-MM-DD) are given together');
      }
      const v = await products.get(productVersion.slice(0, at), productVersion.slice(at + 1));
      read = [];
      if (v.content.tariffSeries) {
        const tariff = await decisioning.tariffInForce(v.content.tariffSeries, startDate);
        if (!tariff) return problem(c, 422, `No version of the tariff ${v.content.tariffSeries} is in force on ${startDate}`);
        const terms = v.content.priceTermsSeries ? await decisioning.priceTermsInForce(v.content.priceTermsSeries, startDate) : null;
        if (v.content.priceTermsSeries && !terms) return problem(c, 422, `No version of the price terms ${v.content.priceTermsSeries} is in force on ${startDate}`);
        read = pricedFacts(tariff.content, terms?.content);
      }
    }
    const fields = await catalog.listReferences('price-field');
    const byKey = new Map(fields.map((f) => [`${f.definition!.appliesTo}.field.${f.code}`, f]));
    const lang = c.req.header('accept-language');
    const all = factCatalog(fields.map((f) => ({ code: f.code, active: f.active, definition: f.definition! })));
    const facts = read ? read.flatMap((key) => all.filter((f) => f.key === key)) : all;
    const items = facts.map((fact) => {
      const f = byKey.get(fact.key);
      if (!f) return { ...fact, givenByChannel: channelGives(fact.key) };
      const d = f.definition!;
      return {
        ...fact,
        givenByChannel: channelGives(fact.key),
        label: labelFor(f.labels, lang),
        labels: f.labels,
        active: f.active,
        ...(d.type === 'code' ? { codes: { values: d.codes!.map((x) => x.code) }, values: d.codes!.map((x) => ({ ...x, label: labelFor(x.labels, lang) })) } : {}),
        ...(d.min !== undefined ? { min: d.min } : {}),
        ...(d.max !== undefined ? { max: d.max } : {}),
        ...(d.species ? { species: d.species } : {}),
      };
    });
    return sendPage(c, items);
  });

  // Products (ADR 0023). The catalog checks species itself and asks decisioning
  // through the service, never its tables (ADR 0001).
  const products =
    d.products ??
    new ProductService({
      products: new InMemoryProductStore(),
      clock: d.clock,
      speciesActive: async (code) => (await catalog.listReferences('species', { active: true })).some((i) => i.code === code),
      ruleSeriesInForce: async (series, onDate) => (await decisioning.rulesInForce(series, onDate)) !== null,
      tariffProblems: async (series, onDate, product) => {
        const t = await decisioning.tariffInForce(series, onDate);
        return t ? tariffCoverage(t.content, product) : null;
      },
      priceTermsProblems: async (series, onDate, product) => {
        const t = await decisioning.priceTermsInForce(series, onDate);
        if (!t) return null;
        return t.content.market === product.market && t.content.currency === product.currency ? [] : [`The price terms are for ${t.content.market} in ${t.content.currency}`];
      },
      underwritingProblems: async (series, onDate, product) => {
        const u = await decisioning.underwritingInForce(series, onDate);
        return u ? underwritingCoverage(u.content, product) : null;
      },
    });
  const withName = (c: Context, v: ProductVersion) => ({
    ...v,
    id: productVersionId(v),
    name: labelFor(v.content.names, c.req.header('accept-language')),
  });
  const productVersion = '/v1/products/:product/versions/:version';
  const pathOf = (c: Context) => [c.req.param('product') ?? '', c.req.param('version') ?? ''] as const;

  app.get('/v1/product-versions', async (c) => {
    const date = c.req.query('onSale');
    if (!date) return problem(c, 422, 'onSale is required: the date the versions are on sale');
    const market = c.req.query('market');
    const species = c.req.query('species');
    const items = await products.onSale(date, { ...(market ? { market } : {}), ...(species ? { species } : {}) });
    return sendPage(c, items.map((v) => withName(c, v)));
  });

  app.get('/v1/products', async (c) =>
    sendPage(
      c,
      (await products.allProducts()).map((p) => ({ product: p.product, versions: p.versions.map((v) => withName(c, v)) })),
    ),
  );

  app.get('/v1/products/:product/versions', async (c) => sendPage(c, (await products.list(c.req.param('product'))).map((v) => withName(c, v))));

  app.post('/v1/products/:product/versions', async (c) => {
    const r = await readJson(c, 'ProductDraft');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({
      status: 201,
      body: withName(c, await products.createDraft(c.req.param('product'), r.body, c.get('principal').subject)),
    }));
  });

  app.get(productVersion, async (c) => send(c, withName(c, await products.get(...pathOf(c)))));

  app.put(productVersion, async (c) => {
    const r = await readJson(c, 'ProductDraftUpdate');
    if (!r.ok) return r.res;
    return send(c, withName(c, await products.updateDraft(...pathOf(c), r.body)));
  });

  app.get(`${productVersion}/vet-care-terms`, async (c) => {
    const raw = c.req.query('annualLimit');
    const annualLimit = raw === undefined ? undefined : Number(raw);
    if (annualLimit !== undefined && (!Number.isSafeInteger(annualLimit) || annualLimit < 0)) {
      return problem(c, 422, 'annualLimit must be a non-negative integer');
    }
    const deductible = c.req.query('deductible');
    const v = await products.get(...pathOf(c));
    return send(c, vetCareTermsFor(v, { ...(annualLimit !== undefined ? { annualLimit } : {}), ...(deductible ? { deductible } : {}) }));
  });

  const productStep = (path: string, schema: string, run: (p: string, v: string, by: string, body: any) => Promise<ProductVersion>) =>
    app.post(`${productVersion}/${path}`, async (c) => {
      const r = await readJson(c, schema);
      if (!r.ok) return r.res;
      return idempotent(c, r.body, async () => ({ status: 200, body: withName(c, await run(...pathOf(c), c.get('principal').subject, r.body)) }));
    });
  productStep('submissions', 'EmptyRequest', (p, v, by) => products.submit(p, v, by));
  productStep('returns', 'ReasonRequest', (p, v, _by, b) => products.returnToDraft(p, v, b.reason));
  productStep('publications', 'EmptyRequest', (p, v, by) => products.publish(p, v, by));
  productStep('sales-endings', 'SalesEndRequest', (p, v, by, b) => products.endSales(p, v, b.salesTo, by, b.reason));

  // Parties first: the animal register checks owners against them (ADR 0026).
  const parties =
    d.parties ??
    new PartyService({
      store: new InMemoryPartyStore(),
      clock: d.clock,
      ids: { next: (prefix) => `${prefix}_${crypto.randomUUID().replaceAll('-', '')}` },
    });
  // The animal register (ADR 0024). Scope: the caller's markets. A role bound to a
  // clinic or to policies sees no animals, since the register cannot tell which are theirs.
  const animals =
    d.animals ??
    new AnimalService({
      store: new InMemoryAnimalStore(),
      references: { get: (kind, code) => catalog.getReference(kind, code).catch(() => null), priceFields: () => priceFieldsOf(catalog) },
      parties,
      clock: d.clock,
      ids: { next: (prefix) => `${prefix}_${crypto.randomUUID().replaceAll('-', '')}` },
    });
  const sees = (scope: Scope, a: AnimalRecord) =>
    !scope.clinicId && !scope.policyIds && (scope.markets === '*' || scope.markets.has(a.market));
  const visibleAnimal = async (c: Context<Env>) => {
    const id = c.req.param('animalId') ?? '';
    const a = await animals.get(id).catch((e: unknown) => {
      if (e instanceof AnimalError && e.code === 'not_found') return null;
      throw e;
    });
    if (!a || !sees(c.get('scope'), a)) throw new AnimalError('not_found', `Animal ${id} does not exist`);
    return a;
  };

  app.get('/v1/animals', async (c) => {
    const filters = (['microchip', 'registration', 'passport', 'ownerPartyId'] as const).flatMap((k) => {
      const v = c.req.query(k);
      return v === undefined ? [] : [[k, v] as const];
    });
    if (filters.length !== 1) return problem(c, 422, 'Give exactly one of microchip, registration, passport or ownerPartyId');
    const [key, value] = filters[0]!;
    const found = key === 'ownerPartyId' ? await animals.findByOwner(value) : await animals.findByIdentifier({ type: key as IdentifierType, value });
    return sendPage(c, found.filter((a) => sees(c.get('scope'), a)));
  });

  // Lookup by identifier (ADR 0025): only animals open for lookup, as a summary
  // without owners, so bindings to a clinic or to policies do not limit it. Markets do.
  app.get('/v1/animal-summaries', async (c) => {
    const filters = IDENTIFIER_TYPES.flatMap((k) => {
      const v = c.req.query(k);
      return v === undefined ? [] : [[k, v] as const];
    });
    if (filters.length !== 1) return problem(c, 422, 'Give exactly one of microchip, registration or passport');
    const [type, value] = filters[0]!;
    const scope = c.get('scope');
    const found = await animals.lookup({ type, value });
    return sendPage(c, found.filter((a) => scope.markets === '*' || scope.markets.has(a.market)));
  });

  app.post('/v1/animals', async (c) => {
    const r = await readJson(c, 'RegisterAnimalRequest');
    if (!r.ok) return r.res;
    const scope = c.get('scope');
    if (scope.clinicId || scope.policyIds || !(scope.markets === '*' || scope.markets.has(r.body.market))) {
      return problem(c, 403, 'Not permitted', 'The market is outside the caller\'s scope');
    }
    return idempotent(c, r.body, async () => ({ status: 201, body: await animals.register(r.body, c.get('principal').subject) }));
  });

  app.get('/v1/animals/:animalId', async (c) => send(c, await visibleAnimal(c)));

  // Litters (ADR 0027): same scope as animals.
  app.post('/v1/litters', async (c) => {
    const r = await readJson(c, 'RegisterLitterRequest');
    if (!r.ok) return r.res;
    const scope = c.get('scope');
    if (scope.clinicId || scope.policyIds || !(scope.markets === '*' || scope.markets.has(r.body.market))) {
      return problem(c, 403, 'Not permitted', 'The market is outside the caller\'s scope');
    }
    return idempotent(c, r.body, async () => ({ status: 201, body: await animals.registerLitter(r.body, c.get('principal').subject) }));
  });

  app.get('/v1/litters/:litterId', async (c) => {
    const id = c.req.param('litterId');
    const l = await animals.getLitter(id);
    const scope = c.get('scope');
    if (scope.clinicId || scope.policyIds || !(scope.markets === '*' || scope.markets.has(l.market))) {
      throw new AnimalError('not_found', `Litter ${id} does not exist`);
    }
    return send(c, l);
  });

  app.put('/v1/animals/:animalId', async (c) => {
    const a = await visibleAnimal(c);
    const r = await readJson(c, 'CorrectAnimalRequest');
    if (!r.ok) return r.res;
    return send(c, await animals.correct(a.id, r.body, c.get('principal').subject));
  });

  app.get('/v1/animals/:animalId/revisions', async (c) => sendPage(c, await animals.revisions((await visibleAnimal(c)).id)));

  app.post('/v1/animals/:animalId/identifiers', async (c) => {
    const a = await visibleAnimal(c);
    const r = await readJson(c, 'IdentifierInput');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: await animals.addIdentifier(a.id, r.body, c.get('principal').subject) }));
  });

  app.post('/v1/animals/:animalId/ownerships', async (c) => {
    const a = await visibleAnimal(c);
    const r = await readJson(c, 'TransferAnimalRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: await animals.transfer(a.id, r.body, c.get('principal').subject) }));
  });

  // Parties (ADR 0026). Same scope as animals: the caller's markets, and no
  // parties for roles bound to a clinic or to policies. Personal numbers are
  // masked in every response and searched for in a request body, never in the URL.
  const inMarkets = (scope: Scope, market: string) => !scope.clinicId && !scope.policyIds && (scope.markets === '*' || scope.markets.has(market));
  const hasPrivacy = (c: Context<Env>) => permissionsOf(c.get('principal').roles, c.get('roles')).has('parties:privacy');
  // A restricted party (ADR 0028) is visible only with parties:privacy.
  const seesParty = (c: Context<Env>, p: PartyRecord) => inMarkets(c.get('scope'), p.market) && (hasPrivacy(c) || !parties.isRestricted(p));
  const visibleParty = async (c: Context<Env>) => {
    const id = c.req.param('partyId') ?? '';
    const p = await parties.get(id).catch((e: unknown) => {
      if (e instanceof PartyError && e.code === 'not_found') return null;
      throw e;
    });
    if (!p || !seesParty(c, p)) throw new PartyError('not_found', `Party ${id} does not exist`);
    return p;
  };
  const visibleErasure = async (c: Context<Env>): Promise<ErasureRequest> => {
    const r = await parties.getErasureRequest(c.req.param('requestId') ?? '');
    if (!inMarkets(c.get('scope'), r.market)) throw new PartyError('not_found', `Erasure request ${r.id} does not exist`);
    return r;
  };

  app.post('/v1/parties/searches', async (c) => {
    const r = await readJson(c, 'PartySearchRequest');
    if (!r.ok) return r.res;
    // By number, or by a part of the name or email (ADR 0039). Both come in the body and are never logged.
    const scope = c.get('scope');
    const found =
      'text' in r.body
        ? await parties.search(r.body.text, scope.markets === '*' ? '*' : [...scope.markets])
        : await parties.findByIdentifier(r.body);
    return send(c, { items: found.filter((p) => seesParty(c, p)).map(publicView) });
  });

  app.post('/v1/parties', async (c) => {
    const r = await readJson(c, 'RegisterPartyRequest');
    if (!r.ok) return r.res;
    const scope = c.get('scope');
    if (scope.clinicId || scope.policyIds || !(scope.markets === '*' || scope.markets.has(r.body.market))) {
      return problem(c, 403, 'Not permitted', 'The market is outside the caller\'s scope');
    }
    return idempotent(c, r.body, async () => ({ status: 201, body: publicView(await parties.register(r.body, c.get('principal').subject)) }));
  });

  app.get('/v1/parties/:partyId', async (c) => send(c, publicView(await visibleParty(c))));

  app.put('/v1/parties/:partyId', async (c) => {
    const p = await visibleParty(c);
    const r = await readJson(c, 'ChangePartyRequest');
    if (!r.ok) return r.res;
    return send(c, publicView(await parties.change(p.id, r.body, c.get('principal').subject)));
  });

  // Erasure (ADR 0028): request, approve with four eyes, or reject.
  app.post('/v1/parties/:partyId/erasure-requests', async (c) => {
    const p = await visibleParty(c);
    const r = await readJson(c, 'ErasureRequestInput');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: await parties.requestErasure(p.id, r.body, c.get('principal').subject) }));
  });

  app.get('/v1/erasure-requests', async (c) => {
    const status = c.req.query('status');
    if (status !== undefined && status !== 'pending' && status !== 'decided') return problem(c, 422, 'status is pending or decided');
    const partyId = c.req.query('partyId');
    const items = await parties.listErasureRequests({
      ...(partyId ? { partyId } : {}),
      ...(status ? { pending: status === 'pending' } : {}),
    });
    return sendPage(c, items.filter((r) => inMarkets(c.get('scope'), r.market)));
  });

  app.get('/v1/erasure-requests/:requestId', async (c) => send(c, await visibleErasure(c)));

  app.post('/v1/erasure-requests/:requestId/approvals', async (c) => {
    const e = await visibleErasure(c);
    const r = await readJson(c, 'ErasureApprovalInput');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: await parties.approveErasure(e.id, r.body, c.get('principal').subject) }));
  });

  app.post('/v1/erasure-requests/:requestId/rejections', async (c) => {
    const e = await visibleErasure(c);
    const r = await readJson(c, 'ErasureRejectionInput');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: await parties.rejectErasure(e.id, r.body, c.get('principal').subject) }));
  });

  // Policies (ADR 0029). Scope: the caller's markets, and for a role bound to
  // policies only those. A role bound to a clinic sees none.
  const policies =
    d.policies ??
    new PolicyService({
      store: new InMemoryPolicyStore(),
      products: productPort(products),
      animals: animalPort(animals),
      parties,
      tariffs: decisioning,
      underwriting: decisioning,
      priceFields: () => priceFieldsOf(catalog),
      clock: d.clock,
      ids: { next: (prefix) => `${prefix}_${crypto.randomUUID().replaceAll('-', '')}` },
    });
  /** Whether the caller may set a premium other than the tariff's (ADR 0030). */
  const priceRights = (c: Context<Env>) => ({ mayOverridePrice: permissionsOf(c.get('principal').roles, c.get('roles')).has('policies:price-override') });
  const seesPolicy = (scope: Scope, p: PolicyRecord) => !scope.clinicId && coversPolicy(scope, p.market, p.id);
  const visiblePolicy = async (c: Context<Env>) => {
    const id = c.req.param('policyId') ?? '';
    const p = await policies.get(id).catch((e: unknown) => {
      if (e instanceof PolicyError && e.code === 'not_found') return null;
      throw e;
    });
    if (!p || !seesPolicy(c.get('scope'), p)) throw new PolicyError('not_found', `Policy ${id} does not exist`);
    return p;
  };

  app.post('/v1/policies', async (c) => {
    const r = await readJson(c, 'IssuePolicyRequest');
    if (!r.ok) return r.res;
    const scope = c.get('scope');
    if (scope.clinicId || scope.policyIds || !(scope.markets === '*' || scope.markets.has(r.body.market))) {
      return problem(c, 403, 'Not permitted', 'The market is outside the caller\'s scope');
    }
    return idempotent(c, r.body, async () => ({ status: 201, body: await policies.issue(r.body, c.get('principal').subject, priceRights(c)) }));
  });

  // A whole litter at once, held by the breeder, in a litter group (ADR 0007, 0027).
  app.post('/v1/litters/:litterId/policies', async (c) => {
    const r = await readJson(c, 'IssueLitterRequest');
    if (!r.ok) return r.res;
    const scope = c.get('scope');
    if (scope.clinicId || scope.policyIds || !(scope.markets === '*' || scope.markets.has(r.body.market))) {
      return problem(c, 403, 'Not permitted', 'The market is outside the caller\'s scope');
    }
    return idempotent(c, r.body, async () => ({ status: 201, body: await policies.issueLitter(c.req.param('litterId'), r.body, c.get('principal').subject, priceRights(c)) }));
  });

  // Applications for products with underwriting rules (ADR 0031). A role bound to
  // a clinic or to policies neither applies nor sees applications.
  const seesApplication = (scope: Scope, a: Application) => !scope.clinicId && !scope.policyIds && (scope.markets === '*' || scope.markets.has(a.market));

  app.post('/v1/applications', async (c) => {
    const r = await readJson(c, 'ApplicationRequest');
    if (!r.ok) return r.res;
    const scope = c.get('scope');
    if (scope.clinicId || scope.policyIds || !(scope.markets === '*' || scope.markets.has(r.body.market))) {
      return problem(c, 403, 'Not permitted', 'The market is outside the caller\'s scope');
    }
    return idempotent(c, r.body, async () => ({ status: 201, body: await policies.apply(r.body, c.get('principal').subject, priceRights(c)) }));
  });

  app.get('/v1/applications', async (c) => {
    const status = c.req.query('status');
    if (status !== undefined && !['accepted', 'referred', 'declined', 'withdrawn', 'expired'].includes(status)) {
      return problem(c, 422, 'status is accepted, referred, declined, withdrawn or expired');
    }
    const q = (k: string) => c.req.query(k);
    const items = await policies.listApplications({
      ...(status ? { status: status as ApplicationStatus } : {}),
      ...(q('market') ? { market: q('market') } : {}),
      ...(q('animalId') ? { animalId: q('animalId') } : {}),
      ...(q('policyholderPartyId') ? { policyholderPartyId: q('policyholderPartyId') } : {}),
    });
    return sendPage(c, items.filter((a) => seesApplication(c.get('scope'), a)));
  });

  const visibleApplication = async (c: Context<Env>) => {
    const id = c.req.param('applicationId') ?? '';
    const a = await policies.getApplication(id);
    if (!seesApplication(c.get('scope'), a)) throw new PolicyError('not_found', `Application ${id} does not exist`);
    return a;
  };

  app.get('/v1/applications/:applicationId', async (c) => send(c, await visibleApplication(c)));

  // A person's decision on a referred application (ADR 0031).
  app.post('/v1/applications/:applicationId/decisions', async (c) => {
    const a = await visibleApplication(c);
    const r = await readJson(c, 'ApplicationDecisionRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: await policies.decideApplication(a.id, r.body, c.get('principal').subject) }));
  });

  app.post('/v1/applications/:applicationId/withdrawals', async (c) => {
    const a = await visibleApplication(c);
    const r = await readJson(c, 'ApplicationWithdrawalRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: await policies.withdrawApplication(a.id, r.body, c.get('principal').subject) }));
  });

  // Offers to prospective customers (ADR 0047). They hold names and email
  // addresses of people who are not customers: a role bound to a clinic or to
  // policies neither makes nor sees them.
  const seesOffer = (scope: Scope, o: Offer) => !scope.clinicId && !scope.policyIds && (scope.markets === '*' || scope.markets.has(o.market));

  app.post('/v1/offers', async (c) => {
    const r = await readJson(c, 'OfferRequest');
    if (!r.ok) return r.res;
    const scope = c.get('scope');
    if (scope.clinicId || scope.policyIds || !(scope.markets === '*' || scope.markets.has(r.body.market))) {
      return problem(c, 403, 'Not permitted', 'The market is outside the caller\'s scope');
    }
    return idempotent(c, r.body, async () => {
      const by = c.get('principal').subject;
      const offer = await policies.createOffer(r.body, by);
      // The offer is stored; its PDF is made now if it can be. Without it the answer says why, and it can be made later (ADR 0047).
      const pdf = await makeOfferPdf(offerPdfDeps(), offer, by).then(
        () => null,
        (e: unknown) => {
          if (!(e instanceof DocumentError && e.code === 'unavailable')) console.error(`[offer] ${offer.id}: the PDF was not made`, e);
          return e instanceof DocumentError && e.code === 'unavailable' ? ('unavailable' as const) : ('failed' as const);
        },
      );
      return { status: 201, body: { ...(await offerView(offer)), ...(pdf ? { pdfProblem: pdf } : {}) } };
    });
  });

  const offerPdfDeps = () => ({ documents, products, catalog, parties, communications, clock: d.clock });
  /** An offer with the PDFs made of it, newest first (ADR 0047). */
  const offerView = async (o: Offer) => ({
    ...o,
    ...(offerPartyOf(o) ? { partyId: offerPartyOf(o) } : {}),
    documents: (await documents.list({ offerId: o.id })).map((x) => ({ id: x.id, sha256: x.sha256, size: x.size, createdAt: x.createdAt })),
  });

  app.get('/v1/offers', async (c) => {
    const q = (k: string) => c.req.query(k);
    const status = q('status');
    if (status !== undefined && !['open', 'accepted', 'expired', 'withdrawn'].includes(status)) {
      return problem(c, 422, 'status is open, accepted, expired or withdrawn');
    }
    const from = q('from');
    if (from !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(from)) return problem(c, 422, 'from must be YYYY-MM-DD');
    const items = await policies.listOffers({
      ...(status ? { status: status as OfferStatus } : {}),
      ...(q('market') ? { market: q('market') } : {}),
      ...(q('email') ? { email: q('email') } : {}),
      ...(q('partyId') ? { partyId: q('partyId') } : {}),
      ...(from ? { from } : {}),
    });
    return sendPage(c, items.filter((o) => seesOffer(c.get('scope'), o)));
  });

  const visibleOffer = async (c: Context<Env>) => {
    const id = c.req.param('offerId') ?? '';
    const o = await policies.getOffer(id);
    if (!seesOffer(c.get('scope'), o)) throw new PolicyError('not_found', `Offer ${id} not found`);
    return o;
  };

  app.get('/v1/offers/:offerId', async (c) => send(c, await offerView(await visibleOffer(c))));

  app.post('/v1/offers/:offerId/withdrawals', async (c) => {
    const o = await visibleOffer(c);
    const r = await readJson(c, 'OfferWithdrawalRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: await offerView(await policies.withdrawOffer(o.id, r.body.reason, c.get('principal').subject)) }));
  });

  // An erasure request (ADR 0028) from someone who did not become a customer: found by
  // GET /v1/offers?email=, and erased at once with its PDF (ADR 0047 §6).
  app.post('/v1/offers/:offerId/erasures', async (c) => {
    const o = await visibleOffer(c);
    const r = await readJson(c, 'OfferErasureRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({
      status: 201,
      body: await offerView(await eraseOfferWithDocuments({ policies, documents: () => documents }, o.id, { basis: 'erasure-request', reason: r.body.reason }, c.get('principal').subject)),
    }));
  });

  // An offer tied to an identified customer (ADR 0047). Needs parties:read too: the caller names a party.
  app.post('/v1/offers/:offerId/party-links', async (c) => {
    const o = await visibleOffer(c);
    if (!permissionsOf(c.get('principal').roles, c.get('roles')).has('parties:read')) return problem(c, 403, 'Not permitted', 'Tying an offer to a customer needs parties:read too');
    const r = await readJson(c, 'OfferPartyRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: await offerView(await policies.linkOffer(o.id, r.body, c.get('principal').subject)) }));
  });

  // The offer's PDF made again, e.g. when it could not be made with the offer. Only while the offer holds.
  app.post('/v1/offers/:offerId/documents', async (c) => {
    const o = await visibleOffer(c);
    const r = await readJson(c, 'Empty');
    if (!r.ok) return r.res;
    if (o.status !== 'open' || o.erasure) return problem(c, 409, `Offer ${o.id} is ${o.erasure ? 'erased' : o.status}`, 'A PDF is made only of an open offer');
    return idempotent(c, { offerId: o.id }, async () => ({ status: 201, body: await makeOfferPdf(offerPdfDeps(), o, c.get('principal').subject) }));
  });


  // Notices to the customer (ADR 0032). Scope: the caller's markets; a role bound
  // to policies sees only notices on its policies, and a clinic none.
  const communications =
    d.communications ??
    new CommunicationsService({
      store: new InMemoryNoticeStore(),
      settings: new InMemoryNoticeSettingsStore(),
      policies: policySource(policies),
      parties: partySource(parties),
      claims: claimSource(d.service),
      clock: d.clock,
      ids: { next: (prefix) => `${prefix}_${crypto.randomUUID().replaceAll('-', '')}` },
    });
  const seesNotice = (scope: Scope, n: NoticeView) =>
    !scope.clinicId && (scope.markets === '*' || scope.markets.has(n.market)) && (!scope.policyIds || (n.policyId !== undefined && scope.policyIds.has(n.policyId)));
  const visibleNotice = async (c: Context<Env>) => {
    const id = c.req.param('noticeId') ?? '';
    const n = await communications.get(id).catch((e: unknown) => {
      if (e instanceof CommunicationsError && e.code === 'not_found') return null;
      throw e;
    });
    if (!n || !seesNotice(c.get('scope'), n)) throw new CommunicationsError('not_found', `Notice ${id} does not exist`);
    return n;
  };

  app.get('/v1/notices', async (c) => {
    const q = (k: string) => c.req.query(k);
    const status = q('status');
    if (status !== undefined && !['pending', 'sent', 'failed'].includes(status)) return problem(c, 422, 'status is pending, sent or failed');
    const type = q('type');
    if (type !== undefined && !(NOTICE_TYPES as readonly string[]).includes(type)) return problem(c, 422, `type is one of ${NOTICE_TYPES.join(', ')}`);
    const flag = (k: string) => {
      const v = q(k);
      return v === undefined ? undefined : v === 'true';
    };
    const items = await communications.list({
      ...(status ? { status: status as NoticeView['status'] } : {}),
      ...(type ? { type: type as NoticeType } : {}),
      ...(q('market') ? { market: q('market') } : {}),
      ...(q('policyId') ? { policyId: q('policyId') } : {}),
      ...(q('applicationId') ? { applicationId: q('applicationId') } : {}),
      ...(q('invoiceId') ? { invoiceId: q('invoiceId') } : {}),
      ...(q('recipientPartyId') ? { recipientPartyId: q('recipientPartyId') } : {}),
      ...(q('offerId') ? { offerId: q('offerId') } : {}),
      ...(flag('attention') ? { attention: true } : {}),
      ...(flag('overdue') ? { overdue: true } : {}),
      ...(flag('late') ? { late: true } : {}),
    });
    return sendPage(c, items.filter((n) => seesNotice(c.get('scope'), n)));
  });

  app.get('/v1/notices/:noticeId', async (c) => send(c, await visibleNotice(c)));

  // Billing (ADR 0040). Scope: the caller's markets. A role bound to policies sees
  // only the plans of its policies and no accounts, and a clinic nothing.
  const billing =
    d.billing ??
    new BillingService({
      store: new InMemoryBillingStore(),
      products: billingProductSource(products),
      policies: billingPolicySource(policies),
      clock: d.clock,
      ids: { next: (prefix) => `${prefix}_${crypto.randomUUID().replaceAll('-', '')}` },
    });
  const inBillingMarket = (scope: Scope, market: string) => scope.markets === '*' || scope.markets.has(market);
  const seesAccount = (scope: Scope, market: string) => !scope.clinicId && !scope.policyIds && inBillingMarket(scope, market);
  const seesPlan = (scope: Scope, p: { market: string; policyId: string }) => !scope.clinicId && inBillingMarket(scope, p.market) && (!scope.policyIds || scope.policyIds.has(p.policyId));

  app.get('/v1/payer-accounts', async (c) => {
    const partyId = c.req.query('partyId');
    const market = c.req.query('market');
    const items = await billing.accounts({ ...(partyId ? { partyId } : {}), ...(market ? { market } : {}) });
    return sendPage(c, items.filter((a) => seesAccount(c.get('scope'), a.market)));
  });

  app.get('/v1/payer-accounts/:accountId', async (c) => {
    const id = c.req.param('accountId');
    const a = await billing.account(id);
    if (!seesAccount(c.get('scope'), a.market)) throw new BillingError('not_found', `Payer account ${id} does not exist`);
    return send(c, a);
  });

  app.post('/v1/payer-accounts/:accountId/payment-method-changes', async (c) => {
    const id = c.req.param('accountId');
    const r = await readJson(c, 'PaymentMethodChangeRequest');
    if (!r.ok) return r.res;
    const a = await billing.account(id);
    if (!seesAccount(c.get('scope'), a.market)) throw new BillingError('not_found', `Payer account ${id} does not exist`);
    return idempotent(c, r.body, async () => {
      await billing.changePaymentMethod(id, r.body, c.get('principal').subject);
      return { status: 200, body: await billing.account(id) };
    });
  });

  app.get('/v1/payer-accounts/:accountId/payment-method-changes', async (c) => {
    const id = c.req.param('accountId');
    const a = await billing.account(id);
    if (!seesAccount(c.get('scope'), a.market)) throw new BillingError('not_found', `Payer account ${id} does not exist`);
    return sendPage(c, await billing.paymentMethodChanges(id));
  });

  // An invoice may hold several of the payer's policies: a role bound to policies sees it only if it holds none but its own.
  const seesInvoice = (scope: Scope, i: { market: string; lines: { policyId: string }[] }) =>
    !scope.clinicId && inBillingMarket(scope, i.market) && (!scope.policyIds || i.lines.every((l) => scope.policyIds!.has(l.policyId)));

  app.get('/v1/invoices', async (c) => {
    const q = (k: string) => c.req.query(k);
    const status = q('status') as 'open' | 'partly-paid' | 'paid' | 'credited' | undefined;
    const items = await billing.invoices({ ...(q('accountId') ? { accountId: q('accountId') } : {}), ...(q('policyId') ? { policyId: q('policyId') } : {}), ...(q('market') ? { market: q('market') } : {}), ...(status ? { status } : {}) });
    return sendPage(c, items.filter((i) => seesInvoice(c.get('scope'), i)));
  });

  app.get('/v1/invoices/:invoiceId', async (c) => {
    const id = c.req.param('invoiceId');
    const i = await billing.invoice(id);
    if (!seesInvoice(c.get('scope'), i)) throw new BillingError('not_found', `Invoice ${id} does not exist`);
    return send(c, i);
  });

  // A page where the customer pays what is left on an invoice, e.g. Stripe Checkout (ADR 0040, punkt 12).
  app.post('/v1/invoices/:invoiceId/checkout-sessions', async (c) => {
    const id = c.req.param('invoiceId');
    const i = await billing.invoice(id);
    if (!seesInvoice(c.get('scope'), i)) throw new BillingError('not_found', `Invoice ${id} does not exist`);
    const r = await readJson(c, 'CheckoutSessionRequest');
    if (!r.ok) return r.res;
    const body = r.body as { provider?: string; successUrl: string; cancelUrl: string; locale?: string };
    for (const u of [body.successUrl, body.cancelUrl]) {
      const url = URL.canParse(u) ? new URL(u) : null;
      if (!url || !(url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))) return problem(c, 422, 'successUrl and cancelUrl must be https, or http on localhost');
    }
    if (i.open <= 0) throw new BillingError('conflict', `Invoice ${i.number} has nothing left to pay`);
    const provider = body.provider ?? payments.checkoutProviders()[0];
    if (!provider) throw new PaymentsError('not_found', 'The installation has no payment provider with a payment page');
    return idempotent(c, body, async () => {
      const session = await payments.createCheckout(provider, {
        market: i.market,
        currency: i.currency,
        amount: i.open,
        reference: i.reference.value,
        description: `${i.number}`,
        successUrl: body.successUrl,
        cancelUrl: body.cancelUrl,
        ...(body.locale ? { locale: body.locale } : {}),
        // An hour: long enough to pay, short enough that the amount is still what is left.
        expiresAt: new Date(Date.parse(d.clock.now()) + 3_600_000).toISOString(),
        idempotencyKey: `petvold-checkout-${c.req.header('idempotency-key')}`,
      });
      return { status: 201, body: { ...session, invoiceId: i.id, amount: i.open, currency: i.currency } };
    });
  });

  // Credit notes and write-offs a person makes (ADR 0040, punkt 5 and 10): alone within the limit, else a proposal.
  app.post('/v1/invoices/:invoiceId/credit-notes', async (c) => {
    const id = c.req.param('invoiceId');
    const inv = await billing.invoice(id);
    if (!seesInvoice(c.get('scope'), inv)) throw new BillingError('not_found', `Invoice ${id} does not exist`);
    const r = await readJson(c, 'CreditInvoiceRequest');
    if (!r.ok) return r.res;
    const p = c.get('principal');
    return idempotent(c, r.body, async () => {
      const out = await billing.credit(id, r.body, p.subject, amountLimitsOf(p.roles, c.get('roles'), 'credit'));
      return 'creditNote' in out ? { status: 201, body: out.creditNote } : { status: 202, body: out.proposal };
    });
  });

  app.get('/v1/credit-proposals', async (c) => {
    const q = (k: string) => c.req.query(k);
    const status = q('status') as 'proposed' | 'approved' | 'returned' | undefined;
    const items = await billing.creditProposals({ ...(status ? { status } : {}), ...(q('invoiceId') ? { invoiceId: q('invoiceId') } : {}), ...(q('market') ? { market: q('market') } : {}) });
    return sendPage(c, items.filter((x) => seesAccount(c.get('scope'), x.market)));
  });

  const visibleCreditProposal = async (c: Context<Env>) => {
    const id = c.req.param('proposalId')!;
    const p = await billing.creditProposal(id);
    if (!seesAccount(c.get('scope'), p.market)) throw new BillingError('not_found', `Proposal ${id} does not exist`);
    return p;
  };

  app.get('/v1/credit-proposals/:proposalId', async (c) => send(c, await visibleCreditProposal(c)));

  // Recovery of a lowered claim payout (ADR 0040, punkt 8): proposed by billing, decided by a person.
  const visibleRecovery = async (c: Context) => {
    const id = c.req.param('recoveryId')!;
    const r = await billing.recovery(id);
    if (!seesPayment(c.get('scope'), r.market)) throw new BillingError('not_found', `Recovery ${id} does not exist`);
    return r;
  };

  app.get('/v1/recoveries', async (c) => {
    const status = c.req.query('status') as Recovery['status'] | undefined;
    const market = c.req.query('market');
    const claimId = c.req.query('claimId');
    const items = await billing.recoveries({ ...(status ? { status } : {}), ...(market ? { market } : {}), ...(claimId ? { claimId } : {}) });
    return sendPage(c, items.filter((x) => seesPayment(c.get('scope'), x.market)));
  });

  app.get('/v1/recoveries/:recoveryId', async (c) => send(c, await visibleRecovery(c)));

  app.post('/v1/recoveries/:recoveryId/decisions', async (c) => {
    const recovery = await visibleRecovery(c);
    const r = await readJson(c, 'RecoveryDecisionRequest');
    if (!r.ok) return r.res;
    const p = c.get('principal');
    return idempotent(c, r.body, async () => ({ status: 201, body: await billing.decideRecovery(recovery.id, r.body, p.subject, amountLimitsOf(p.roles, c.get('roles'), 'credit')) }));
  });

  app.post('/v1/credit-proposals/:proposalId/approvals', async (c) => {
    const proposal = await visibleCreditProposal(c);
    const r = await readJson(c, 'Empty');
    if (!r.ok) return r.res;
    const p = c.get('principal');
    return idempotent(c, r.body, async () => ({ status: 201, body: await billing.approveCreditProposal(proposal.id, p.subject, amountLimitsOf(p.roles, c.get('roles'), 'credit')) }));
  });

  app.post('/v1/credit-proposals/:proposalId/returns', async (c) => {
    const proposal = await visibleCreditProposal(c);
    const r = await readJson(c, 'ReturnCreditProposalRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: await billing.returnCreditProposal(proposal.id, r.body.reason, c.get('principal').subject) }));
  });

  // A credit note follows its invoice's scope.
  const seesCredit = (scope: Scope, c: { market: string; lines: { policyId: string }[] }) => seesInvoice(scope, c);

  app.get('/v1/credit-notes', async (c) => {
    const q = (k: string) => c.req.query(k);
    const items = await billing.creditNotes({ ...(q('invoiceId') ? { invoiceId: q('invoiceId') } : {}), ...(q('accountId') ? { accountId: q('accountId') } : {}), ...(q('policyId') ? { policyId: q('policyId') } : {}) });
    return sendPage(c, items.filter((x) => seesCredit(c.get('scope'), x)));
  });

  app.get('/v1/credit-notes/:creditNoteId', async (c) => {
    const id = c.req.param('creditNoteId');
    const note = await billing.creditNote(id);
    if (!seesCredit(c.get('scope'), note)) throw new BillingError('not_found', `Credit note ${id} does not exist`);
    return send(c, note);
  });

  // Credit paid back to the payer (ADR 0040, punkt 6).
  app.get('/v1/refunds', async (c) => {
    const q = (k: string) => c.req.query(k);
    const items = await billing.refunds({ ...(q('accountId') ? { accountId: q('accountId') } : {}), ...(q('market') ? { market: q('market') } : {}) });
    return sendPage(c, items.filter((r) => seesAccount(c.get('scope'), r.market)));
  });

  app.post('/v1/payer-accounts/:accountId/refunds', async (c) => {
    const id = c.req.param('accountId');
    const a = await billing.account(id);
    if (!seesAccount(c.get('scope'), a.market)) throw new BillingError('not_found', `Payer account ${id} does not exist`);
    const r = await readJson(c, 'RefundRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: await billing.requestRefund(id, r.body, c.get('principal').subject) }));
  });

  // Payments on the payers' accounts (ADR 0040): matched by reference, or waiting for a person.
  app.get('/v1/received-payments', async (c) => {
    const q = (k: string) => c.req.query(k);
    const status = q('status') as 'matched' | 'unmatched' | undefined;
    const items = await billing.receivedPayments({ ...(q('accountId') ? { accountId: q('accountId') } : {}), ...(q('market') ? { market: q('market') } : {}), ...(status ? { status } : {}) });
    return sendPage(c, items.filter((p) => seesAccount(c.get('scope'), p.market)));
  });

  app.get('/v1/received-payments/:paymentId', async (c) => {
    const id = c.req.param('paymentId');
    const p = await billing.receivedPayment(id);
    if (!seesAccount(c.get('scope'), p.market)) throw new BillingError('not_found', `Payment ${id} does not exist`);
    return send(c, p);
  });

  app.post('/v1/received-payments/:paymentId/matches', async (c) => {
    const id = c.req.param('paymentId');
    const p = await billing.receivedPayment(id);
    if (!seesAccount(c.get('scope'), p.market)) throw new BillingError('not_found', `Payment ${id} does not exist`);
    const r = await readJson(c, 'MatchPaymentRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: await billing.matchPayment(id, r.body, c.get('principal').subject) }));
  });

  app.get('/v1/premium-plans', async (c) => {
    const policyId = c.req.query('policyId');
    const accountId = c.req.query('accountId');
    const items = await billing.plans({ ...(policyId ? { policyId } : {}), ...(accountId ? { accountId } : {}) });
    return sendPage(c, items.filter((p) => seesPlan(c.get('scope'), p)));
  });

  // Payments (ADR 0017, 0040). Scope: the caller's markets; a role bound to a
  // clinic or to policies sees none, since a payment is not yet tied to a policy.
  const payments =
    d.payments ??
    new PaymentsService({ store: new InMemoryPaymentsStore(), providers: [], clock: d.clock, ids: { next: (prefix) => `${prefix}_${crypto.randomUUID().replaceAll('-', '')}` } });
  const seesPayment = (scope: Scope, market: string) => !scope.clinicId && !scope.policyIds && inBillingMarket(scope, market);

  app.get('/v1/payments', async (c) => {
    const market = c.req.query('market');
    const reference = c.req.query('reference');
    const items = await payments.payments({ ...(market ? { market } : {}), ...(reference ? { reference } : {}) });
    return sendPage(c, items.filter((p) => seesPayment(c.get('scope'), p.market)));
  });

  // The bank's files (ADR 0040, punkt 12): read in by a signed-in person or integration, all or nothing.
  app.post('/v1/payment-files', async (c) => {
    const length = Number(c.req.header('content-length') ?? 0);
    if (length > MAX_PAYMENT_FILE_BYTES + 64 * 1024) return problem(c, 413, `The file is larger than ${MAX_PAYMENT_FILE_BYTES / 1024 / 1024} MB`);
    const form = await c.req.parseBody().catch(() => null);
    const file = form?.file;
    if (!(file instanceof File)) return problem(c, 422, 'The request is multipart/form-data with the file in the part file');
    if (file.size > MAX_PAYMENT_FILE_BYTES) return problem(c, 413, `The file is larger than ${MAX_PAYMENT_FILE_BYTES / 1024 / 1024} MB`);
    const provider = typeof form?.provider === 'string' && form.provider ? form.provider : 'bank-file';
    const body = await file.text();
    return idempotent(c, { sha256: sha256(new TextEncoder().encode(body)), provider }, async () => {
      try {
        return { status: 201, body: await payments.importFile(provider, body, c.get('principal').subject) };
      } catch (e) {
        if (e instanceof PaymentsError && e.code === 'unknown_provider') throw new PaymentsError('not_found', `The installation has no adapter ${provider} that takes files`);
        if (e instanceof ProviderNotificationError) throw new PaymentsError('validation', e.message);
        throw e;
      }
    });
  });

  // Autogiro (ADR 0042): the file to Bankgirot, and the draws. Autogiro is in SE.
  app.post('/v1/autogiro-files', async (c) => {
    const r = await readJson(c, 'AutogiroFileRequest');
    if (!r.ok) return r.res;
    if (!seesPayment(c.get('scope'), 'SE')) return problem(c, 403, 'Not permitted', 'Autogiro is in SE, outside the caller\'s scope');
    return idempotent(c, r.body, async () => {
      const { content, partyIds: _p, ...file } = await payments.makeAutogiroFile(c.get('principal').subject);
      return { status: 201, body: { ...file, erased: content === null } };
    });
  });

  // Bankgirot's reports in (ADR 0042, punkt 6): mandate notifications, payment specifications, rejected payments.
  app.post('/v1/autogiro-reports', async (c) => {
    if (!seesPayment(c.get('scope'), 'SE')) return problem(c, 403, 'Not permitted', 'Autogiro is in SE, outside the caller\'s scope');
    const length = Number(c.req.header('content-length') ?? 0);
    if (length > MAX_PAYMENT_FILE_BYTES + 64 * 1024) return problem(c, 413, `The file is larger than ${MAX_PAYMENT_FILE_BYTES / 1024 / 1024} MB`);
    const form = await c.req.parseBody().catch(() => null);
    const file = form?.file;
    if (!(file instanceof File)) return problem(c, 422, 'The request is multipart/form-data with the file in the part file');
    if (file.size > MAX_PAYMENT_FILE_BYTES) return problem(c, 413, `The file is larger than ${MAX_PAYMENT_FILE_BYTES / 1024 / 1024} MB`);
    // Bankgirot's files are ISO 8859-1.
    const body = Buffer.from(await file.arrayBuffer()).toString('latin1');
    return idempotent(c, { sha256: sha256(new TextEncoder().encode(body)) }, async () => {
      const { duplicate, ...report } = await payments.importAutogiroReport(body, c.get('principal').subject);
      return { status: duplicate ? 200 : 201, body: { ...report, duplicate } };
    });
  });

  app.get('/v1/autogiro-reports', async (c) => {
    return sendPage(c, seesPayment(c.get('scope'), 'SE') ? await payments.autogiroReports() : []);
  });

  app.get('/v1/autogiro-files', async (c) => {
    const files = seesPayment(c.get('scope'), 'SE') ? await payments.autogiroFiles() : [];
    return sendPage(c, files.map(({ content, partyIds: _p, ...f }) => ({ ...f, erased: content === null })));
  });

  app.get('/v1/autogiro-files/:fileId/file', async (c) => {
    if (!seesPayment(c.get('scope'), 'SE')) throw new PaymentsError('not_found', `Autogiro file ${c.req.param('fileId')} does not exist`);
    const f = await payments.autogiroFile(c.req.param('fileId'));
    if (f.content === null) return problem(c, 410, 'The file is erased: a party in it was erased');
    return c.body(Buffer.from(f.content, 'latin1'), 200, {
      'content-type': 'text/plain; charset=iso-8859-1',
      'content-disposition': `attachment; filename="petvold-autogiro-${f.createdAt.slice(0, 10)}-${f.id}.txt"`,
      'x-content-sha256': f.sha256,
      'cache-control': 'no-store',
    });
  });

  app.get('/v1/collections', async (c) => {
    const invoiceId = c.req.query('invoiceId');
    const payerAccountId = c.req.query('payerAccountId');
    const partyId = c.req.query('partyId');
    if (!invoiceId && !payerAccountId && !partyId) return problem(c, 422, 'Unprocessable', 'Give invoiceId, payerAccountId or partyId');
    const items = await payments.collections({ ...(invoiceId ? { invoiceId } : {}), ...(payerAccountId ? { payerAccountId } : {}), ...(partyId ? { partyId } : {}) });
    return sendPage(
      c,
      items.filter((x) => seesPayment(c.get('scope'), x.market)).map(({ sourceEventId: _s, ...x }) => x),
    );
  });

  // Payouts for the bank (ADR 0040, punkt 12): the pending ones in a pain.001, which the bank confirms in camt.054.
  app.post('/v1/payout-files', async (c) => {
    const r = await readJson(c, 'PayoutFileRequest');
    if (!r.ok) return r.res;
    const body = r.body as { provider?: string; market: string; currency: string; executionDate?: string };
    if (!seesPayment(c.get('scope'), body.market)) throw new PaymentsError('not_found', `No payouts in ${body.market}`);
    return idempotent(c, body, async () => {
      const { content: _content, ...file } = await payments.makePayoutFile({ provider: body.provider ?? 'bank-file', market: body.market, currency: body.currency, ...(body.executionDate ? { executionDate: body.executionDate } : {}) }, c.get('principal').subject);
      return { status: 201, body: { ...file, erased: false } };
    });
  });

  app.get('/v1/payout-files', async (c) => {
    const market = c.req.query('market');
    const files = await payments.payoutFiles(market ? { market } : {});
    return sendPage(c, files.filter((f) => seesPayment(c.get('scope'), f.market)).map(({ content, ...f }) => ({ ...f, erased: content === null })));
  });

  app.get('/v1/payout-files/:fileId/file', async (c) => {
    const f = await payments.payoutFile(c.req.param('fileId'));
    if (!seesPayment(c.get('scope'), f.market)) throw new PaymentsError('not_found', `Payout file ${f.id} does not exist`);
    if (f.content === null) return problem(c, 410, 'The file is erased: a payee in it was erased');
    return c.body(f.content, 200, {
      'content-type': 'application/xml; charset=utf-8',
      'content-disposition': `attachment; filename="petvold-payouts-${f.market}-${f.executionDate}-${f.id}.xml"`,
      'x-content-sha256': f.sha256,
      'cache-control': 'no-store',
    });
  });

  app.get('/v1/payment-files', async (c) => {
    const provider = c.req.query('provider');
    return sendPage(c, await payments.paymentFiles(provider ? { provider } : {}));
  });

  app.get('/v1/payments/:paymentId', async (c) => {
    const id = c.req.param('paymentId');
    const p = await payments.payment(id);
    if (!seesPayment(c.get('scope'), p.market)) throw new PaymentsError('not_found', `Payment ${id} does not exist`);
    return send(c, p);
  });

  // Import of an existing book (ADR 0049): tried, then loaded by someone else.
  // Only for a caller that is not bound (a customer has policyIds too), in the run's market.
  const imports =
    d.imports ?? new ImportsService({ store: new InMemoryImportsStore(), clock: d.clock, ids: { next: (prefix) => `${prefix}_${crypto.randomUUID().replaceAll('-', '')}` } });
  const mayImport = (scope: Scope, market: string) => !scope.clinicId && !scope.policyIds && (scope.markets === '*' || scope.markets.has(market));

  app.post('/v1/imports', async (c) => {
    const length = Number(c.req.header('content-length') ?? 0);
    if (length > MAX_IMPORT_BYTES) return problem(c, 413, `The files are larger than ${MAX_IMPORT_BYTES / 1024 / 1024} MB together: split them into several runs`);
    const form = await c.req.parseBody().catch(() => null);
    const market = form?.market;
    if (typeof market !== 'string' || !/^[A-Z]{2}$/.test(market)) return problem(c, 422, 'The request is multipart/form-data with the market in the part market');
    if (!mayImport(c.get('scope'), market)) return problem(c, 403, 'Not permitted', "The market is outside the caller's scope");
    const files: { part: string; text: string }[] = [];
    for (const [name, value] of Object.entries(form ?? {})) {
      if (name === 'market') continue;
      if (!(value instanceof File)) return problem(c, 422, `The part ${name} is not a file`);
      files.push({ part: name, text: await value.text() });
    }
    const fingerprint = { market, files: files.map((f) => ({ part: f.part, sha256: sha256(new TextEncoder().encode(f.text)) })) };
    return idempotent(c, fingerprint, async () => ({ status: 201, body: await imports.validate(market, files, importParts({ parties, animals, policies, billing, claims: d.service }), c.get('principal').subject) }));
  });

  app.get('/v1/imports', async (c) => {
    const market = c.req.query('market');
    const scope = c.get('scope');
    return sendPage(c, (await imports.runs(market ? { market } : {})).filter((r) => mayImport(scope, r.market)));
  });

  const visibleImport = async (c: Context<Env>) => {
    const run = await imports.run(c.req.param('importId')!);
    if (!mayImport(c.get('scope'), run.market)) throw new ImportError('not_found', `Import ${run.id} does not exist`);
    return run;
  };

  app.get('/v1/imports/:importId', async (c) => send(c, await visibleImport(c)));

  app.post('/v1/imports/:importId/loads', async (c) => {
    const r = await readJson(c, 'Empty');
    if (!r.ok) return r.res;
    const run = await visibleImport(c);
    return idempotent(c, r.body, async () => {
      const loaded = await imports.load(run.id, importParts({ parties, animals, policies, billing, claims: d.service }), c.get('principal').subject);
      // What was loaded is booked even when loading stopped part way: a new run of the files skips it (ADR 0049).
      if (loaded.status === 'loaded' || loaded.status === 'failed') await bookOpening(loaded.id, loaded.market);
      return { status: 201, body: loaded };
    });
  });

  /**
   * The import's opening entry (ADR 0049), per currency: the invoices still open
   * in the old system, on the payer accounts this run loaded. A repeat books nothing new.
   */
  const bookOpening = async (importId: string, market: string) => {
    const owed = new Map<string, { payerAccountId: string; amount: number }[]>();
    for (const m of (await imports.mappings(importId)).filter((x) => x.part === 'payers')) {
      for (const i of await billing.invoices({ accountId: m.id })) {
        if (!i.imported) continue;
        owed.set(i.currency, [...(owed.get(i.currency) ?? []), { payerAccountId: i.accountId, amount: i.open }]);
      }
    }
    for (const [currency, receivables] of owed) {
      await accounting.bookOpening({ importId, market, currency, onDate: marketDate(market, d.clock.now()), receivables });
    }
  };

  // Accounting (ADR 0040, punkt 9): the verifications and the balances. Scope: the caller's markets.
  const accounting =
    d.accounting ??
    new AccountingService({ store: new InMemoryAccountingStore(), sources: { invoice: async () => null, creditNote: async () => null }, clock: d.clock, ids: { next: (prefix) => `${prefix}_${crypto.randomUUID().replaceAll('-', '')}` } });
  const accountingFilter = (c: Context<Env>) => {
    const q = (k: string) => c.req.query(k);
    return { ...(q('market') ? { market: q('market') } : {}), ...(q('from') ? { from: q('from') } : {}), ...(q('to') ? { to: q('to') } : {}), ...(q('objectId') ? { objectId: q('objectId') } : {}) };
  };

  app.get('/v1/verifications', async (c) => {
    const items = await accounting.verifications(accountingFilter(c));
    return sendPage(c, items.filter((v) => seesPayment(c.get('scope'), v.market)));
  });

  app.get('/v1/verifications/:verificationId', async (c) => {
    const id = c.req.param('verificationId');
    const v = await accounting.verification(id);
    if (!seesPayment(c.get('scope'), v.market)) throw new AccountingError('not_found', `Verification ${id} does not exist`);
    return send(c, v);
  });

  // The day close (ADR 0040, punkt 9): closed days, each day's file, and the chart of accounts.
  app.get('/v1/day-closes', async (c) => {
    const q = (k: string) => c.req.query(k);
    const items = await accounting.dayCloses({ ...(q('market') ? { market: q('market') } : {}), ...(q('from') ? { from: q('from') } : {}), ...(q('to') ? { to: q('to') } : {}) });
    return sendPage(c, items.filter((x) => seesPayment(c.get('scope'), x.market)));
  });

  app.get('/v1/day-closes/:market/:day/file', async (c) => {
    const market = c.req.param('market');
    if (!seesPayment(c.get('scope'), market)) throw new AccountingError('not_found', `The day is not closed in ${market}`);
    const { close, csv } = await accounting.dayFile(market, c.req.param('day'));
    return c.body(csv, 200, {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="petvold-${close.market}-${close.day}.csv"`,
      'x-content-sha256': close.csvSha256,
    });
  });

  app.get('/v1/settings/chart-of-accounts', async (c) => send(c, await accounting.chart()));

  app.get('/v1/settings/chart-of-accounts/versions', async (c) => sendPage(c, await accounting.chartVersions()));

  app.post('/v1/settings/chart-of-accounts/versions', async (c) => {
    const r = await readJson(c, 'ChangeChartOfAccountsRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: await accounting.changeChart(r.body, c.get('principal').subject) }));
  });

  app.get('/v1/account-balances', async (c) => {
    const market = c.req.query('market');
    if (!market) return problem(c, 422, 'market is required');
    if (!seesPayment(c.get('scope'), market)) return problem(c, 403, 'Not permitted', "The market is outside the caller's scope");
    return send(c, { market, items: await accounting.balances(accountingFilter(c)) });
  });

  // Payees and payouts (ADR 0040, punkt 8). Same scope as payments.
  app.get('/v1/payees/:partyId/accounts', async (c) => {
    const items = await payments.payeeAccounts({ partyId: c.req.param('partyId') });
    return sendPage(c, items.filter((a) => seesPayment(c.get('scope'), a.market)));
  });

  app.post('/v1/payees/:partyId/accounts', async (c) => {
    const partyId = c.req.param('partyId');
    const scope = c.get('scope');
    // A customer (ADR 0048) gives only its own details. They are held like any new details (UTB-07).
    if (scope.partyId && scope.partyId !== partyId) return problem(c, 404, `Party ${partyId} does not exist`);
    const r = await readJson(c, 'PayeeAccountInput');
    if (!r.ok) return r.res;
    const own = !!scope.partyId && !scope.clinicId && inBillingMarket(scope, r.body.market);
    if (!own && !seesPayment(scope, r.body.market)) return problem(c, 403, 'Not permitted', "The market is outside the caller's scope");
    return idempotent(c, r.body, async () => {
      const a = await payments.addPayeeAccount({ partyId }, r.body, c.get('principal').subject);
      return { status: 201, body: (await payments.payeeAccounts({ partyId })).find((x) => x.id === a.id)! };
    });
  });

  // Mandates for direct debit (ADR 0042). Same scope as payments.
  app.get('/v1/mandates', async (c) => {
    const partyId = c.req.query('partyId');
    const payerAccountId = c.req.query('payerAccountId');
    if (!partyId && !payerAccountId) return problem(c, 422, 'Unprocessable', 'Give partyId or payerAccountId');
    const items = await payments.mandates({ ...(partyId ? { partyId } : {}), ...(payerAccountId ? { payerAccountId } : {}) });
    return sendPage(c, items.filter((m) => seesPayment(c.get('scope'), m.market)));
  });

  app.post('/v1/mandates', async (c) => {
    const r = await readJson(c, 'MandateInput');
    if (!r.ok) return r.res;
    if (!seesPayment(c.get('scope'), r.body.market)) return problem(c, 403, 'Not permitted', "The market is outside the caller's scope");
    return idempotent(c, r.body, async () => ({ status: 201, body: await payments.registerMandate(r.body, c.get('principal').subject) }));
  });

  app.get('/v1/mandates/:mandateId', async (c) => {
    const m = await payments.mandate(c.req.param('mandateId'));
    if (!seesPayment(c.get('scope'), m.market)) throw new PaymentsError('not_found', `Mandate ${m.id} does not exist`);
    return send(c, m);
  });

  app.post('/v1/mandates/:mandateId/cancellations', async (c) => {
    const r = await readJson(c, 'CancelMandateRequest');
    if (!r.ok) return r.res;
    const m = await payments.mandate(c.req.param('mandateId'));
    if (!seesPayment(c.get('scope'), m.market)) throw new PaymentsError('not_found', `Mandate ${m.id} does not exist`);
    return idempotent(c, r.body, async () => ({ status: 200, body: await payments.cancelMandate(m.id, r.body, c.get('principal').subject) }));
  });

  // A clinic with an agreement on direct settlement is paid like a party (ADR 0040, punkt 8).
  app.get('/v1/clinics/:clinicId/accounts', async (c) => {
    const items = await payments.payeeAccounts({ clinicId: c.req.param('clinicId') });
    return sendPage(c, items.filter((a) => seesPayment(c.get('scope'), a.market)));
  });

  app.post('/v1/clinics/:clinicId/accounts', async (c) => {
    const clinicId = c.req.param('clinicId');
    const r = await readJson(c, 'PayeeAccountInput');
    if (!r.ok) return r.res;
    if (!seesPayment(c.get('scope'), r.body.market)) return problem(c, 403, 'Not permitted', "The market is outside the caller's scope");
    return idempotent(c, r.body, async () => {
      const a = await payments.addPayeeAccount({ clinicId }, r.body, c.get('principal').subject);
      return { status: 201, body: (await payments.payeeAccounts({ clinicId })).find((x) => x.id === a.id)! };
    });
  });

  app.get('/v1/clinic-agreements', async (c) => {
    const q = (k: string) => c.req.query(k);
    const items = await payments.agreements({ ...(q('clinicId') ? { clinicId: q('clinicId') } : {}), ...(q('market') ? { market: q('market') } : {}) });
    return sendPage(c, items.filter((a) => seesPayment(c.get('scope'), a.market)));
  });

  app.post('/v1/clinic-agreements', async (c) => {
    const r = await readJson(c, 'ClinicAgreementInput');
    if (!r.ok) return r.res;
    if (!seesPayment(c.get('scope'), r.body.market)) return problem(c, 403, 'Not permitted', "The market is outside the caller's scope");
    return idempotent(c, r.body, async () => ({ status: 201, body: await payments.addAgreement(r.body, c.get('principal').subject) }));
  });

  app.post('/v1/clinic-agreements/:agreementId/endings', async (c) => {
    const id = c.req.param('agreementId');
    const a = await payments.agreement(id);
    if (!seesPayment(c.get('scope'), a.market)) throw new PaymentsError('not_found', `Agreement ${id} does not exist`);
    const r = await readJson(c, 'EndClinicAgreementRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: await payments.endAgreement(id, r.body, c.get('principal').subject) }));
  });

  app.get('/v1/payouts', async (c) => {
    const q = (k: string) => c.req.query(k);
    const status = q('status') as 'awaiting-details' | 'held' | 'pending' | 'paid' | 'failed' | undefined;
    const items = await payments.payouts({
      ...(status ? { status } : {}),
      ...(q('claimId') ? { claimId: q('claimId') } : {}),
      ...(q('partyId') ? { partyId: q('partyId') } : {}),
      ...(q('clinicId') ? { clinicId: q('clinicId') } : {}),
      ...(q('market') ? { market: q('market') } : {}),
    });
    return sendPage(c, items.filter((p) => seesPayment(c.get('scope'), p.market)));
  });

  const visiblePayout = async (c: Context<Env>) => {
    const id = c.req.param('payoutId')!;
    const p = await payments.payout(id);
    if (!seesPayment(c.get('scope'), p.market)) throw new PaymentsError('not_found', `Payout ${id} does not exist`);
    return p;
  };

  app.get('/v1/payouts/:payoutId', async (c) => send(c, await visiblePayout(c)));

  app.post('/v1/payouts/:payoutId/releases', async (c) => {
    const p = await visiblePayout(c);
    const r = await readJson(c, 'ReleasePayoutRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: await payments.releasePayout(p.id, c.get('principal').subject, r.body.note) }));
  });

  // Webhook subscriptions (ADR 0033). A subscription's markets must lie within the caller's;
  // only a caller with every market may subscribe to '*'.
  const webhooks =
    d.webhooks ??
    new WebhookService({
      store: new InMemoryWebhookStore(),
      box: new SecretBox(Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64')),
      clock: d.clock,
      ids: { next: (prefix) => `${prefix}_${crypto.randomUUID().replaceAll('-', '')}` },
    });
  const coversMarkets = (scope: Scope, markets: string[] | '*') =>
    !scope.clinicId && !scope.policyIds && (scope.markets === '*' || (markets !== '*' && markets.every((m) => (scope.markets as ReadonlySet<string>).has(m))));
  const visibleSubscription = async (c: Context<Env>): Promise<Subscription> => {
    const id = c.req.param('subscriptionId') ?? '';
    const s = await webhooks.get(id).catch((e: unknown) => {
      if (e instanceof WebhookError && e.code === 'not_found') return null;
      throw e;
    });
    if (!s || !coversMarkets(c.get('scope'), s.markets)) throw new WebhookError('not_found', `Webhook subscription ${id} does not exist`);
    return s;
  };
  const marketsAllowed = (c: Context<Env>, markets: string[] | '*') => {
    if (!coversMarkets(c.get('scope'), markets)) throw new WebhookError('forbidden', "The subscription's markets lie outside the caller's");
  };

  app.get('/v1/webhook-subscriptions', async (c) => sendPage(c, (await webhooks.list()).filter((s) => coversMarkets(c.get('scope'), s.markets))));

  app.post('/v1/webhook-subscriptions', async (c) => {
    const r = await readJson(c, 'WebhookSubscriptionRequest');
    if (!r.ok) return r.res;
    marketsAllowed(c, r.body.markets);
    return idempotent(c, r.body, async () => ({ status: 201, body: await webhooks.create(r.body, c.get('principal').subject) }));
  });

  app.get('/v1/webhook-subscriptions/:subscriptionId', async (c) => send(c, await visibleSubscription(c)));

  app.put('/v1/webhook-subscriptions/:subscriptionId', async (c) => {
    const s = await visibleSubscription(c);
    const r = await readJson(c, 'WebhookSubscriptionChange');
    if (!r.ok) return r.res;
    marketsAllowed(c, r.body.markets);
    return send(c, await webhooks.change(s.id, r.body, c.get('principal').subject));
  });

  app.post('/v1/webhook-subscriptions/:subscriptionId/secret-rotations', async (c) => {
    const s = await visibleSubscription(c);
    return idempotent(c, {}, async () => ({ status: 201, body: await webhooks.rotateSecret(s.id, c.get('principal').subject) }));
  });

  app.get('/v1/webhook-subscriptions/:subscriptionId/deliveries', async (c) => {
    const s = await visibleSubscription(c);
    const status = c.req.query('status');
    if (status !== undefined && !['pending', 'delivered', 'dead'].includes(status)) return problem(c, 422, 'status is pending, delivered or dead');
    return sendPage(c, await webhooks.deliveries(s.id, status as 'pending' | 'delivered' | 'dead' | undefined));
  });

  app.post('/v1/webhook-subscriptions/:subscriptionId/deliveries/:deliveryId/retries', async (c) => {
    const s = await visibleSubscription(c);
    return idempotent(c, {}, async () => ({ status: 201, body: await webhooks.retry(s.id, c.req.param('deliveryId') ?? '') }));
  });

  app.post('/v1/webhook-subscriptions/:subscriptionId/delivery-retries', async (c) => {
    const s = await visibleSubscription(c);
    return idempotent(c, {}, async () => ({ status: 201, body: { retried: await webhooks.retryAll(s.id) } }));
  });

  // Deliveries across subscriptions, e.g. every dead one, within the caller's markets.
  app.get('/v1/webhook-deliveries', async (c) => {
    const status = c.req.query('status');
    if (status !== undefined && !['pending', 'delivered', 'dead'].includes(status)) return problem(c, 422, 'status is pending, delivered or dead');
    const subscriptionId = c.req.query('subscriptionId');
    const visible = new Set((await webhooks.list()).filter((s) => coversMarkets(c.get('scope'), s.markets)).map((s) => s.id));
    const items = await webhooks.allDeliveries({ ...(status ? { status: status as 'pending' | 'delivered' | 'dead' } : {}), ...(subscriptionId ? { subscriptionId } : {}) });
    return sendPage(c, items.filter((d) => visible.has(d.subscriptionId)));
  });

  app.get('/v1/settings/notices', async (c) => send(c, await communications.settings()));

  app.get('/v1/settings/notices/versions', async (c) => sendPage(c, await communications.settingsVersions()));

  app.post('/v1/settings/notices/versions', async (c) => {
    const r = await readJson(c, 'ChangeNoticeSettingsRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: await communications.changeSettings(r.body, c.get('principal').subject) }));
  });

  app.post('/v1/notices/:noticeId/deliveries', async (c) => {
    const n = await visibleNotice(c);
    const r = await readJson(c, 'DeliveryRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: await communications.addDelivery(n.id, r.body, c.get('principal').subject) }));
  });

  // The questions a channel asks before an application (ADR 0031), from the rules in force.
  app.get('/v1/application-questions', async (c) => {
    const productVersion = c.req.query('productVersion') ?? '';
    const species = c.req.query('species') ?? '';
    const [product, version] = productVersion.split('@');
    if (!product || !version || !species) return problem(c, 422, 'Give productVersion, e.g. SE-HUND-BAS@2026.1, and species');
    const v = await products.get(product, version);
    const scope = c.get('scope');
    if (!(scope.markets === '*' || scope.markets.has(v.content.market))) return problem(c, 403, 'Not permitted', 'The market is outside the caller\'s scope');
    const date = c.req.query('date') ?? marketDate(v.content.market, d.clock.now());
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return problem(c, 422, 'date must be YYYY-MM-DD');
    const series = v.content.underwritingSeries;
    if (!series) return problem(c, 409, `${productVersion} has no underwriting rules`);
    const rules = await decisioning.underwritingInForce(series, date);
    if (!rules) return problem(c, 409, `The underwriting series ${series} has no published version in force on ${date}`);
    const lang = c.req.header('accept-language');
    return send(c, {
      productVersion,
      species,
      rules: rules.ref,
      questions: questionsFor(rules.content, species).map((q) => ({ id: q.id, type: q.type, label: labelFor(q.labels, lang), labels: q.labels })),
    });
  });

  app.get('/v1/policies', async (c) => {
    const q = (k: string) => c.req.query(k);
    const animalId = q('animalId');
    const partyId = q('policyholderPartyId');
    const listed = ['market', 'createdFrom', 'createdTo'].some((k) => q(k) !== undefined);
    if (animalId !== undefined || partyId !== undefined) {
      if (animalId !== undefined && partyId !== undefined) return problem(c, 422, 'Give one of animalId or policyholderPartyId');
      if (listed) return problem(c, 422, 'market, createdFrom and createdTo list the policies taken out; they do not go with animalId or policyholderPartyId');
      const found = animalId !== undefined ? await policies.findByAnimal(animalId) : await policies.findByPolicyholder(partyId!);
      return sendPage(c, found.filter((p) => seesPolicy(c.get('scope'), p)));
    }
    // The policies taken out, newest first. The scope is applied to the list, and only the page is read.
    const scope = c.get('scope');
    if (scope.clinicId) return sendPage(c, []);
    const market = q('market');
    const markets = scope.markets === '*' ? (market ? [market] : undefined) : [...scope.markets].filter((m) => !market || m === market);
    const issued = (await policies.listIssued({ ...(markets ? { markets } : {}), ...(q('createdFrom') ? { from: q('createdFrom') } : {}), ...(q('createdTo') ? { to: q('createdTo') } : {}) })).filter((p) =>
      coversPolicy(scope, p.market, p.id),
    );
    const page = pageOf(c, issued);
    if ('error' in page) return problem(c, 422, page.error);
    return send(c, { items: await Promise.all(page.items.map((p) => policies.get(p.id))), ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}) });
  });

  app.get('/v1/policies/:policyId', async (c) => send(c, await visiblePolicy(c)));

  app.post('/v1/policies/:policyId/cancellations', async (c) => {
    const p = await visiblePolicy(c);
    const r = await readJson(c, 'CancelPolicyRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: await policies.cancel(p.id, r.body, c.get('principal').subject) }));
  });

  // Price indication (ADR 0030). Nothing is stored. A caller bound to a clinic or
  // to policies gives the facts itself: it may not read animals or parties.
  app.post('/v1/quotes', async (c) => {
    const r = await readJson(c, 'QuoteRequest');
    if (!r.ok) return r.res;
    const scope = c.get('scope');
    if (!(scope.markets === '*' || scope.markets.has(r.body.market))) return problem(c, 403, 'Not permitted', 'The market is outside the caller\'s scope');
    if ((scope.clinicId || scope.policyIds) && (r.body.animalId !== undefined || r.body.policyholderPartyId !== undefined || r.body.groupId !== undefined)) {
      return problem(c, 403, 'Not permitted', 'Give the animal and the postal code instead of ids');
    }
    return send(c, await policies.quote(r.body));
  });

  app.post('/v1/policies/:policyId/changes', async (c) => {
    const p = await visiblePolicy(c);
    const r = await readJson(c, 'ChangePolicyRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: await policies.change(p.id, r.body, c.get('principal').subject, priceRights(c)) }));
  });

  app.post('/v1/policies/:policyId/renewals', async (c) => {
    const p = await visiblePolicy(c);
    const r = await readJson(c, 'RenewPolicyRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: await policies.renew(p.id, r.body, c.get('principal').subject, priceRights(c)) }));
  });


  // Proposals from the animal register's events (ADR 0029). Same scope as policies.
  const inScope = (c: Context<Env>, pr: Proposal) => {
    const scope = c.get('scope');
    return !scope.clinicId && coversPolicy(scope, pr.market, pr.policyId);
  };
  const visibleProposal = async (c: Context<Env>) => {
    const pr = await policies.getProposal(c.req.param('proposalId') ?? '');
    if (!inScope(c, pr)) throw new PolicyError('not_found', `Proposal ${pr.id} does not exist`);
    return pr;
  };

  app.get('/v1/policy-proposals', async (c) => {
    const status = c.req.query('status');
    if (status !== undefined && status !== 'pending' && status !== 'decided') return problem(c, 422, 'status is pending or decided');
    const policyId = c.req.query('policyId');
    const items = await policies.listProposals({ ...(policyId ? { policyId } : {}), ...(status ? { pending: status === 'pending' } : {}) });
    return sendPage(c, items.filter((pr) => inScope(c, pr)));
  });

  app.get('/v1/policy-proposals/:proposalId', async (c) => send(c, await visibleProposal(c)));

  app.post('/v1/policy-proposals/:proposalId/acceptances', async (c) => {
    const pr = await visibleProposal(c);
    const r = await readJson(c, 'AcceptProposalRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: await policies.acceptProposal(pr.id, r.body, c.get('principal').subject) }));
  });

  app.post('/v1/policy-proposals/:proposalId/rejections', async (c) => {
    const pr = await visibleProposal(c);
    const r = await readJson(c, 'ReasonRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: await policies.rejectProposal(pr.id, r.body, c.get('principal').subject) }));
  });

  // Policy groups for a litter or a household (ADR 0007). The caller's markets;
  // none for roles bound to a clinic or to policies.
  const seesGroup = (c: Context<Env>, g: PolicyGroup) => {
    const scope = c.get('scope');
    return !scope.clinicId && !scope.policyIds && (scope.markets === '*' || scope.markets.has(g.market));
  };
  const visibleGroup = async (c: Context<Env>) => {
    const g = await policies.getGroup(c.req.param('groupId') ?? '');
    if (!seesGroup(c, g)) throw new PolicyError('not_found', `Policy group ${g.id} does not exist`);
    return g;
  };

  app.post('/v1/policy-groups', async (c) => {
    const r = await readJson(c, 'CreatePolicyGroupRequest');
    if (!r.ok) return r.res;
    const scope = c.get('scope');
    if (scope.clinicId || scope.policyIds || !(scope.markets === '*' || scope.markets.has(r.body.market))) {
      return problem(c, 403, 'Not permitted', 'The market is outside the caller\'s scope');
    }
    return idempotent(c, r.body, async () => ({ status: 201, body: await policies.createGroup(r.body, c.get('principal').subject) }));
  });

  app.get('/v1/policy-groups', async (c) => {
    const holderPartyId = c.req.query('policyholderPartyId');
    const policyId = c.req.query('policyId');
    if ((holderPartyId === undefined) === (policyId === undefined)) return problem(c, 422, 'Give exactly one of policyholderPartyId or policyId');
    const found = await policies.findGroups(holderPartyId !== undefined ? { holderPartyId } : { policyId: policyId! });
    return sendPage(c, found.filter((g) => seesGroup(c, g)));
  });

  app.get('/v1/policy-groups/:groupId', async (c) => send(c, await visibleGroup(c)));

  app.post('/v1/policy-groups/:groupId/members', async (c) => {
    const g = await visibleGroup(c);
    const r = await readJson(c, 'AddGroupMemberRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: await policies.addMember(g.id, r.body, c.get('principal').subject) }));
  });

  app.post('/v1/policy-groups/:groupId/members/:policyId/endings', async (c) => {
    const g = await visibleGroup(c);
    const r = await readJson(c, 'EndGroupMemberRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: await policies.endMember(g.id, c.req.param('policyId'), r.body, c.get('principal').subject) }));
  });


  app.post('/v1/policies/:policyId/reinstatements', async (c) => {
    const p = await visiblePolicy(c);
    const r = await readJson(c, 'ReinstatePolicyRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: await policies.reinstate(p.id, r.body, c.get('principal').subject) }));
  });

  app.get('/v1/policies/:policyId/history', async (c) => send(c, await policies.history((await visiblePolicy(c)).id)));

  app.get('/v1/policies/:policyId/snapshot', async (c) => {
    const p = await visiblePolicy(c);
    const date = c.req.query('date');
    const knownAt = c.req.query('knownAt');
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return problem(c, 422, 'date must be YYYY-MM-DD');
    if (knownAt !== undefined && Number.isNaN(Date.parse(knownAt))) return problem(c, 422, 'knownAt must be a date and time');
    const snap = await policies.getPolicyAt(p.id, date, knownAt === undefined ? undefined : new Date(knownAt).toISOString());
    if (!snap) return problem(c, 404, `Policy ${p.id} is not in force on ${date}`);
    return send(c, snap);
  });

  // Retention (ADR 0028). Activity comes from the animal register and the policies.
  const retention =
    d.retention ??
    new RetentionService({
      parties,
      settings: new InMemoryRetentionStore(),
      sources: [
        { name: 'animals', activityOf: (id) => animals.activityOf(id) },
        { name: 'policies', activityOf: (id) => policies.activityOf(id) },
        claimsActivity(policies, d.service),
      ],
      offers: offerRetention({ policies, documents: () => documents }),
      clock: d.clock,
    });

  app.get('/v1/settings/retention', async (c) => send(c, await retention.current()));

  app.get('/v1/settings/retention/versions', async (c) => sendPage(c, await retention.versions()));

  app.post('/v1/settings/retention/versions', async (c) => {
    const r = await readJson(c, 'ChangeRetentionRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: await retention.change(r.body, c.get('principal').subject) }));
  });


  app.get('/v1/parties/:partyId/revisions', async (c) => sendPage(c, await parties.revisions((await visibleParty(c)).id)));

  app.post('/v1/parties/:partyId/identifiers', async (c) => {
    const p = await visibleParty(c);
    const r = await readJson(c, 'PartyIdentifierInput');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: publicView(await parties.addIdentifier(p.id, r.body, c.get('principal').subject)) }));
  });

  // The party's life cycle (ADR 0039): numbers removed, restriction set and lifted, ended and reopened.
  app.post('/v1/parties/:partyId/identifiers/:identifierId/removals', async (c) => {
    const p = await visibleParty(c);
    const r = await readJson(c, 'ReasonRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({
      status: 201,
      body: publicView(await parties.removeIdentifier(p.id, c.req.param('identifierId'), r.body, c.get('principal').subject)),
    }));
  });

  app.post('/v1/parties/:partyId/restrictions', async (c) => {
    const p = await visibleParty(c);
    const r = await readJson(c, 'RestrictPartyRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: publicView(await parties.restrict(p.id, r.body, c.get('principal').subject)) }));
  });

  app.post('/v1/parties/:partyId/restriction-liftings', async (c) => {
    const p = await visibleParty(c);
    const r = await readJson(c, 'ReasonRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: publicView(await parties.liftRestriction(p.id, r.body, c.get('principal').subject)) }));
  });

  app.post('/v1/parties/:partyId/endings', async (c) => {
    const p = await visibleParty(c);
    const r = await readJson(c, 'EndPartyRequest');
    if (!r.ok) return r.res;
    // A policyholder of a policy in force is not ended: the policy is cancelled or transferred first.
    const today = marketDate(p.market, d.clock.now());
    const inForce = (await policies.findByPolicyholder(p.id))
      .filter((x) => x.versions.some((v) => v.status === 'active' && v.policyholderPartyId === p.id && v.validTo > today))
      .map((x) => x.id);
    if (inForce.length) return problem(c, 409, 'Conflict', `Party ${p.id} is the policyholder of policies in force: ${inForce.join(', ')}. Cancel or transfer them first.`);
    return idempotent(c, r.body, async () => ({ status: 201, body: publicView(await parties.end(p.id, r.body, c.get('principal').subject)) }));
  });

  app.post('/v1/parties/:partyId/reopenings', async (c) => {
    const p = await visibleParty(c);
    const r = await readJson(c, 'ReasonRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: publicView(await parties.reopen(p.id, r.body, c.get('principal').subject)) }));
  });

  // Who the caller is, for a user interface. Only a valid token is needed (x-permission signed-in).
  app.get('/v1/me', (c) => {
    const p = c.get('principal');
    const roles = c.get('roles');
    const scope = c.get('scope');
    const permissions = permissionsOf(p.roles, roles);
    return send(c, {
      subject: p.subject,
      roles: p.roles.filter((r) => Object.hasOwn(roles, r)),
      ...(p.roles.some((r) => !Object.hasOwn(roles, r)) ? { unknownRoles: p.roles.filter((r) => !Object.hasOwn(roles, r)) } : {}),
      permissions: [...permissions].sort(),
      scope: {
        markets: scope.markets === '*' ? '*' : [...scope.markets].sort(),
        ...(scope.clinicId ? { clinicId: scope.clinicId } : {}),
        ...(scope.policyIds ? { policyIds: [...scope.policyIds].sort() } : {}),
        ...(scope.partyId ? { partyId: scope.partyId, writablePolicyIds: [...(scope.writablePolicyIds ?? [])].sort() } : {}),
      },
      ...(p.via ? { via: p.via } : {}),
      ...(permissions.has('claims:decide') ? { decisionLimits: amountLimitsOf(p.roles, roles, 'decide') } : {}),
      ...(permissions.has('claims:approve') ? { approvalLimits: amountLimitsOf(p.roles, roles, 'approve') } : {}),
      ...(permissions.has('billing:credit') ? { creditLimits: amountLimitsOf(p.roles, roles, 'credit') } : {}),
    });
  });

  app.get('/v1/settings/roles', async (c) => send(c, await access.current()));

  app.get('/v1/settings/roles/versions', async (c) => sendPage(c, await access.versions()));

  // Four eyes (ADR 0020): a change is proposed, and in force when another person approves it.
  app.get('/v1/settings/roles/changes', async (c) => sendPage(c, await access.changes(1000)));

  app.post('/v1/settings/roles/changes', async (c) => {
    const p = c.get('principal');
    const r = await readJson(c, 'ChangeRolesRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => {
      const change = await access.propose({
        roles: r.body.roles,
        basedOnVersion: r.body.basedOnVersion,
        reason: r.body.reason,
        proposedBy: p.subject,
        callerRoles: p.roles,
      });
      return { status: 201, body: change };
    });
  });

  app.post('/v1/settings/roles/changes/:changeId/approvals', async (c) => {
    const p = c.get('principal');
    const id = c.req.param('changeId');
    await access.getChange(id);
    return idempotent(c, {}, async () => ({ status: 201, body: await access.approve({ id, approvedBy: p.subject, callerRoles: p.roles }) }));
  });

  app.post('/v1/settings/roles/changes/:changeId/rejections', async (c) => {
    const p = c.get('principal');
    const id = c.req.param('changeId');
    await access.getChange(id);
    const r = await readJson(c, 'JobControlRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: await access.reject({ id, rejectedBy: p.subject, reason: r.body.reason }) }));
  });

  // Every operation must have a valid permission in the contract, so a new
  // operation is closed until someone has decided who may call it.
  for (const op of implementedOperations(app)) {
    if (!isOperationPermission(contractPermissions.get(op))) throw new Error(`${op} has no valid x-permission in the contract`);
  }

  // Documents (ADR 0038): files in the archive, opened through links that expire.
  const documents =
    d.documents ??
    new DocumentService({
      store: new InMemoryDocumentStore(),
      blobs: new InMemoryBlobStore(),
      clock: d.clock,
      ids: { next: (prefix) => `${prefix}_${crypto.randomUUID().replaceAll('-', '')}` },
      signingKey: crypto.getRandomValues(new Uint8Array(32)),
      publicBaseUrl: 'http://localhost',
    });
  const can = (c: Context<Env>, p: Permission) => permissionsOf(c.get('principal').roles, c.get('roles')).has(p);
  /**
   * Whether the caller may see a document: the right to what it belongs to,
   * within the scope (ADR 0038 point 6). A claim's document follows the claim.
   */
  const seesDocument = async (c: Context<Env>, doc: StoredDocument): Promise<boolean> => {
    const scope = c.get('scope');
    // A notice's document follows the notice, also when the notice is about a claim.
    if (doc.owner.noticeId) {
      if (!can(c, 'notices:read')) return false;
      const n = await communications.get(doc.owner.noticeId).catch(() => null);
      return !!n && seesNotice(scope, n);
    }
    // An offer's PDF follows the offer: offers:read, in the caller's markets (ADR 0047).
    if (doc.owner.offerId) {
      if (!can(c, 'offers:read')) return false;
      const o = await policies.getOffer(doc.owner.offerId).catch(() => null);
      return !!o && seesOffer(scope, o);
    }
    if (doc.owner.claimId) {
      if (!can(c, 'claims:read')) return false;
      const claim = await d.service.getClaim(doc.owner.claimId).catch(() => null);
      return !!claim && coversClaim(scope, claim);
    }
    return !!doc.owner.policyId && can(c, 'policies:read') && !scope.clinicId && coversPolicy(scope, doc.market, doc.owner.policyId);
  };
  const visibleDocument = async (c: Context<Env>): Promise<StoredDocument> => {
    const id = c.req.param('documentId') ?? '';
    const doc = await documents.get(id).catch((e: unknown) => {
      if (e instanceof DocumentError && e.code === 'not_found') return null;
      throw e;
    });
    if (!doc || !(await seesDocument(c, doc))) throw new DocumentError('not_found', `Document ${id} does not exist`);
    return doc;
  };

  app.post('/v1/claims/:claimId/documents', async (c) => {
    const claim = await d.service.getClaim(c.req.param('claimId'));
    const length = Number(c.req.header('content-length') ?? 0);
    if (length > MAX_UPLOAD_BYTES + 64 * 1024) return problem(c, 422, `The file is larger than ${MAX_UPLOAD_BYTES / 1024 / 1024} MB`);
    const form = await c.req.parseBody().catch(() => null);
    const file = form?.file;
    if (!(file instanceof File)) return problem(c, 422, 'The request is multipart/form-data with the file in the part file');
    const bytes = new Uint8Array(await file.arrayBuffer());
    // The policyholder on the first day of treatment: the customer the claim's documents concern.
    const policy = await policies.get(claim.policyId).catch(() => null);
    const known = policy?.versions.filter((v) => !v.sysTo) ?? [];
    const holder = (known.find((v) => v.validFrom <= claim.treatmentFrom && claim.treatmentFrom < v.validTo) ?? known.at(-1))?.policyholderPartyId;
    return idempotent(c, { sha256: sha256(bytes), name: file.name, type: file.type }, async () => ({
      status: 201,
      body: await documents.upload(
        { bytes, mediaType: file.type, filename: file.name, owner: { claimId: claim.id, policyId: claim.policyId }, partyIds: holder ? [holder] : [], market: claim.market },
        c.get('principal').subject,
      ),
    }));
  });

  app.get('/v1/documents', async (c) => {
    const q = (k: string) => c.req.query(k);
    const filter = {
      ...(q('partyId') ? { partyId: q('partyId')! } : {}),
      ...(q('claimId') ? { claimId: q('claimId')! } : {}),
      ...(q('policyId') ? { policyId: q('policyId')! } : {}),
      ...(q('noticeId') ? { noticeId: q('noticeId')! } : {}),
      ...(q('offerId') ? { offerId: q('offerId')! } : {}),
    };
    if (filter.partyId && !can(c, 'parties:read')) return problem(c, 403, 'Not permitted', 'A customer\'s documents need the permission parties:read');
    const found = await documents.list(filter);
    const visible: StoredDocument[] = [];
    for (const doc of found) if (await seesDocument(c, doc)) visible.push(doc);
    return sendPage(c, visible);
  });

  app.get('/v1/documents/:documentId', async (c) => send(c, await visibleDocument(c)));

  /**
   * A notice as a PDF from Petvold's template (ADR 0038 point 3): the notice's
   * content, and the recipient's name and address, the animal's name and the
   * reasons' texts read now. The document belongs to the notice and concerns
   * its recipient. Making it again gives a new document.
   */
  app.post('/v1/notices/:noticeId/documents', async (c) => {
    const n = await visibleNotice(c);
    const r = await readJson(c, 'Empty');
    if (!r.ok) return r.res;
    return idempotent(c, { noticeId: n.id }, async () => ({
      status: 201,
      body: await makeNoticePdf({ documents, communications, parties, animals, clock: d.clock }, n, c.get('principal').subject),
    }));
  });

  /**
   * Every document about a customer in one list (ADR 0038 point 8), wherever
   * the file is: Petvold's archive, notices the insurer's document system sent,
   * and claim attachments in the insurer's archive. Only what the caller may
   * see: each kind needs its own permission, within the scope.
   */
  app.get('/v1/parties/:partyId/documents', async (c) => {
    const party = await visibleParty(c);
    const scope = c.get('scope');
    const out: Record<string, unknown>[] = [];
    // Claims on the party's policies, for their attachments.
    const claimsOf = async () => {
      if (!can(c, 'claims:read')) return [];
      const policyIds = (await policies.findByPolicyholder(party.id)).map((p) => p.id);
      const all = (await Promise.all(policyIds.map((policyId) => d.service.listClaims({ policyId })))).flat();
      return all.filter((x) => coversClaim(scope, x));
    };
    const claims = await claimsOf();
    const attachments = (await Promise.all(claims.map(async (x) => (await d.service.getAttachments(x.id)).map((a) => ({ ...a, claimNo: x.claimNo, policyId: x.policyId }))))).flat();
    const kindOf = new Map(attachments.flatMap((a) => (a.url.startsWith('urn:petvold:doc:') ? [[a.url.slice('urn:petvold:doc:'.length), a.kind] as const] : [])));
    if (can(c, 'documents:read')) {
      for (const doc of await documents.list({ partyId: party.id })) {
        if (!(await seesDocument(c, doc))) continue;
        out.push({
          source: 'petvold',
          type: doc.owner.noticeId ? 'notice' : doc.owner.offerId ? 'offer' : 'attachment',
          at: doc.createdAt,
          documentId: doc.id,
          mediaType: doc.mediaType,
          size: doc.size,
          sha256: doc.sha256,
          // A notice's PDF names its notice; the template is named after the notice type.
          ...(doc.owner.noticeId ? { noticeId: doc.owner.noticeId, ...(doc.template ? { noticeType: doc.template.name } : {}) } : {}),
          ...(kindOf.get(doc.id) ? { kind: kindOf.get(doc.id) } : {}),
          ...(doc.filename ? { filename: doc.filename } : {}),
          ...(doc.owner.claimId ? { claimId: doc.owner.claimId } : {}),
          ...(doc.owner.policyId ? { policyId: doc.owner.policyId } : {}),
          ...(doc.owner.offerId ? { offerId: doc.owner.offerId } : {}),
          ...(doc.erasedAt ? { erased: true } : {}),
        });
      }
    }
    for (const a of attachments) {
      if (a.url.startsWith('urn:petvold:doc:')) continue;
      out.push({ source: 'insurer', type: 'attachment', at: a.addedAt, kind: a.kind, mediaType: a.mediaType, size: a.size, sha256: a.sha256, url: a.url, claimId: a.claimId, policyId: a.policyId, attachmentId: a.id });
    }
    if (can(c, 'notices:read')) {
      for (const n of await communications.list({ recipientPartyId: party.id })) {
        if (!seesNotice(scope, n)) continue;
        // A PDF Petvold made is in its archive and in the list already.
        if (n.document) continue;
        const sent = n.deliveries.find((x) => x.outcome === 'sent' && x.documentId);
        if (!sent) continue;
        out.push({
          source: 'insurer',
          type: 'notice',
          at: sent.sentAt,
          noticeType: n.type,
          noticeId: n.id,
          archiveId: sent.documentId,
          sha256: sent.sha256,
          channel: sent.channel,
          ...(n.policyId ? { policyId: n.policyId } : {}),
          ...(typeof n.content.claimId === 'string' ? { claimId: n.content.claimId } : {}),
        });
      }
    }
    out.sort((a, b) => String(b.at).localeCompare(String(a.at)));
    return sendPage(c, out);
  });

  app.get('/v1/documents/:documentId/links', async (c) => sendPage(c, await documents.links((await visibleDocument(c)).id)));

  app.post('/v1/documents/:documentId/links', async (c) => {
    const doc = await visibleDocument(c);
    const r = await readJson(c, 'DocumentLinkRequest');
    if (!r.ok) return r.res;
    if (r.body.audience === 'customer' && !can(c, 'documents:share')) return problem(c, 403, 'Not permitted', 'A link for the customer needs the permission documents:share');
    return idempotent(c, r.body, async () => ({ status: 201, body: await documents.createLink(doc.id, r.body, c.get('principal').subject) }));
  });

  app.post('/v1/documents/:documentId/links/:linkId/revocations', async (c) => {
    const doc = await visibleDocument(c);
    const r = await readJson(c, 'Empty');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: await documents.revokeLink(doc.id, c.req.param('linkId'), c.get('principal').subject) }));
  });

  // A link opens the file without a token: the signed, expiring address is the
  // permission (ADR 0038 point 5). Outside the contract, like /healthz.
  app.get('/d/:token', async (c) => {
    try {
      const { document, bytes } = await documents.open(c.req.param('token'));
      const ext = document.mediaType === 'application/pdf' ? 'pdf' : document.mediaType.split('/')[1];
      return c.body(new Uint8Array(bytes), 200, {
        'content-type': document.mediaType,
        'content-length': String(bytes.length),
        'content-disposition': `inline; filename="document.${ext}"`,
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
      });
    } catch (e) {
      if (e instanceof DocumentError && e.code === 'gone') return problem(c, 410, 'The link does not work');
      throw e;
    }
  });

  // A payment service tells Petvold of payments (ADR 0017). Without a token: the
  // adapter checks the service's signature, which is the permission. Outside the
  // contract, like /d/:token, since the body is the service's own format.
  app.post('/provider-notifications/:provider', async (c) => {
    const length = Number(c.req.header('content-length') ?? 0);
    if (length > 1_000_000) return problem(c, 413, 'The notification is too large');
    const body = await c.req.text();
    if (body.length > 1_000_000) return problem(c, 413, 'The notification is too large');
    const headers: Record<string, string> = {};
    c.req.raw.headers.forEach((v, k) => (headers[k.toLowerCase()] = v));
    try {
      const r = await payments.receive(c.req.param('provider'), { headers, body });
      return c.json({ received: r.received.length, duplicates: r.duplicates.length }, 200);
    } catch (e) {
      if (e instanceof PaymentsError && e.code === 'unknown_provider') return problem(c, 404, 'The resource does not exist');
      if (e instanceof ProviderNotificationError) return problem(c, e.code === 'unauthenticated' ? 401 : 400, e.message);
      throw e;
    }
  });

  app.notFound((c) => problem(c, 404, 'The resource does not exist'));

  app.onError((err, c) => {
    if (err instanceof RuleSetError) {
      const status = err.code === 'not_found' ? 404 : err.code === 'conflict' ? 409 : err.code === 'forbidden' ? 403 : 422;
      return problem(c, status, err.message);
    }
    if (err instanceof PolicyError) {
      const status = err.code === 'not_found' ? 404 : err.code === 'conflict' ? 409 : err.code === 'forbidden' ? 403 : 422;
      return problem(c, status, err.message);
    }
    if (err instanceof WebhookError) {
      const status = err.code === 'not_found' ? 404 : err.code === 'conflict' ? 409 : err.code === 'forbidden' ? 403 : 422;
      return problem(c, status, err.message);
    }
    if (err instanceof BillingError) {
      return problem(c, err.code === 'not_found' ? 404 : err.code === 'conflict' ? 409 : err.code === 'forbidden' ? 403 : 422, err.message);
    }
    if (err instanceof ImportError) {
      const status = err.code === 'not_found' ? 404 : err.code === 'conflict' ? 409 : err.code === 'forbidden' ? 403 : 422;
      return problem(c, status, err.message);
    }
    if (err instanceof AccountingError) {
      return problem(c, err.code === 'not_found' ? 404 : err.code === 'conflict' ? 409 : 422, err.message);
    }
    if (err instanceof PaymentsError) {
      const status = err.code === 'not_found' ? 404 : err.code === 'conflict' ? 409 : err.code === 'forbidden' ? 403 : 422;
      return problem(c, status, err.message);
    }
    if (err instanceof CommunicationsError) {
      return problem(c, err.code === 'not_found' ? 404 : err.code === 'conflict' ? 409 : 422, err.message);
    }
    if (err instanceof PartyError) {
      const status = err.code === 'not_found' ? 404 : err.code === 'conflict' ? 409 : err.code === 'forbidden' ? 403 : 422;
      return problem(c, status, err.message);
    }
    if (err instanceof AnimalError) {
      return problem(c, err.code === 'not_found' ? 404 : err.code === 'conflict' ? 409 : 422, err.message);
    }
    if (err instanceof CatalogError) {
      const status = err.code === 'not_found' ? 404 : err.code === 'conflict' ? 409 : err.code === 'forbidden' ? 403 : 422;
      return problem(c, status, err.message);
    }
    if (err instanceof AccessError) {
      return problem(c, err.code === 'not_found' ? 404 : err.code === 'conflict' ? 409 : err.code === 'forbidden' ? 403 : 422, err.message);
    }
    if (err instanceof JobError) {
      return problem(c, err.code === 'not_found' ? 404 : err.code === 'conflict' ? 409 : err.code === 'forbidden' ? 403 : 422, err.message);
    }
    if (err instanceof DocumentError) {
      if (err.code === 'unavailable') return c.body(JSON.stringify({ type: 'https://errors.petvold.dev/503', title: err.message, status: 503 }), 503, { 'content-type': PROBLEM });
      return problem(c, err.code === 'not_found' ? 404 : err.code === 'conflict' ? 409 : err.code === 'gone' ? 410 : 422, err.message);
    }
    if (err instanceof DomainError) {
      const status = err.code === 'not_found' ? 404 : err.code === 'conflict' ? 409 : err.code === 'forbidden' ? 403 : 422;
      return problem(c, status, err.message);
    }
    console.error(err);
    return problem(c, 500, 'Internal error');
  });

  // Runs (ADR 0037): the jobs, their history, pause and run now, and the relay's
  // dead letters. Scope: a job's markets are those within the caller's markets.
  const scheduler =
    d.scheduler ??
    new Scheduler({
      store: new InMemorySchedulingStore(),
      clock: d.clock,
      jobs: defaultJobs({ policies, retention, claims: d.service, billing, accounting }),
      // As the installation does: markets with a product or a retention rule.
      markets: async () =>
        [...new Set([...(await products.allProducts()).flatMap((p) => p.versions.map((v) => v.content.market)), ...Object.keys((await retention.current()).markets)])].sort(),
      holder: 'api',
    });
  const runners = jobRunners({ policies, retention, claims: d.service, billing, accounting }) as unknown as Record<string, JobRunner<unknown>>;
  const byName = new Map(Object.values(runners).map((r) => [r.name, r]));
  const controlId = () => `ctl_${crypto.randomUUID().replaceAll('-', '')}`;
  const scopedMarkets = async (c: Context<Env>) => {
    const all = await scheduler.markets();
    const m = c.get('scope').markets;
    return m === '*' ? all : all.filter((x) => m.has(x));
  };
  const jobView = async (job: string, markets: string[]) => {
    const def = scheduler.job(job)!;
    const schedule = await scheduler.schedule(job);
    const paused = (await scheduler.store.pauses()).find((p) => p.job === job);
    const pendingChange = (await scheduler.store.changes(job, 20)).find((x) => x.status === 'pending');
    const now = d.clock.now();
    return {
      id: def.name,
      schedule,
      ...(paused ? { paused } : {}),
      ...(pendingChange ? { pendingChange } : {}),
      markets: await Promise.all(
        markets.map(async (market) => {
          const [lastRun] = await scheduler.store.listRuns({ job, market, limit: 1 });
          const next =
            !paused && schedule.enabled && schedule.kind === 'daily' ? nextDailyRun(schedule.at, market, now, await scheduler.store.lastScheduledRun(job, market)) : undefined;
          return { market, ...(next ? { nextRunAt: next } : {}), ...(lastRun ? { lastRun } : {}) };
        }),
      ),
    };
  };
  const requireJob = (c: Context<Env>) => {
    const name = c.req.param('job')!;
    if (!scheduler.job(name)) throw new JobError('not_found', `Job ${name} does not exist`);
    return name;
  };

  app.get('/v1/jobs', async (c) => {
    const markets = await scopedMarkets(c);
    return sendPage(c, await Promise.all(scheduler.jobs.map((j) => jobView(j.name, markets))));
  });

  app.get('/v1/jobs/:job', async (c) => {
    const job = requireJob(c);
    return send(c, { ...(await jobView(job, await scopedMarkets(c))), controls: await scheduler.store.controls(job, 20) });
  });

  app.get('/v1/jobs/:job/runs', async (c) => {
    const job = requireJob(c);
    const markets = new Set(await scopedMarkets(c));
    const market = c.req.query('market');
    const runs = await scheduler.store.listRuns({ job, ...(market ? { market } : {}), limit: 2000 });
    return sendPage(c, runs.filter((r) => markets.has(r.market)));
  });

  app.post('/v1/jobs/:job/runs', async (c) => {
    const job = requireJob(c);
    const r = await readJson(c, 'RunJobRequest');
    if (!r.ok) return r.res;
    if (!(await scopedMarkets(c)).includes(r.body.market)) return problem(c, 422, `Market ${r.body.market} is not one of this installation's markets within your scope`);
    return idempotent(c, r.body, async () => {
      const run = await scheduler.run(scheduler.job(job)!, r.body.market, { trigger: 'manual', by: c.get('principal').subject, dryRun: r.body.dryRun ?? false });
      if (!run || run.status === 'skipped') throw new JobError('conflict', `${job} is running in ${r.body.market} on another server`);
      return { status: 201, body: run };
    });
  });

  app.post('/v1/jobs/:job/pauses', async (c) => {
    const job = requireJob(c);
    const r = await readJson(c, 'JobControlRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => {
      const by = c.get('principal').subject;
      const at = d.clock.now();
      const reason = r.body.reason.trim();
      const pause = { job, pausedBy: by, pausedAt: at, reason };
      await (scheduler.store.pause(pause, { id: controlId(), job, action: 'pause', by, at, reason }));
      return { status: 201, body: pause };
    });
  });

  app.post('/v1/jobs/:job/resumptions', async (c) => {
    const job = requireJob(c);
    const r = await readJson(c, 'JobControlRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => {
      const control = { id: controlId(), job, action: 'resume' as const, by: c.get('principal').subject, at: d.clock.now(), reason: r.body.reason.trim() };
      await (scheduler.store.resume(job, control));
      return { status: 201, body: control };
    });
  });

  // Schedule changes with four eyes (ADR 0037): one person proposes, another approves.
  app.get('/v1/jobs/:job/schedule-changes', async (c) => sendPage(c, await scheduler.store.changes(requireJob(c), 1000)));

  app.post('/v1/jobs/:job/schedule-changes', async (c) => {
    const job = requireJob(c);
    if (scheduler.job(job)!.schedule.kind !== 'daily') return problem(c, 422, `${job} has no time of day`);
    const r = await readJson(c, 'ProposeScheduleChangeRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => {
      const change = {
        id: `jsc_${crypto.randomUUID().replaceAll('-', '')}`,
        job,
        at: r.body.at,
        enabled: r.body.enabled,
        reason: r.body.reason.trim(),
        proposedBy: c.get('principal').subject,
        proposedAt: d.clock.now(),
        status: 'pending' as const,
      };
      await scheduler.store.proposeChange(change);
      return { status: 201, body: change };
    });
  });

  const requireChange = async (c: Context<Env>, job: string) => {
    const change = await scheduler.store.getChange(c.req.param('changeId')!);
    if (!change || change.job !== job) throw new JobError('not_found', `Change ${c.req.param('changeId')} does not exist`);
    return change;
  };

  app.post('/v1/jobs/:job/schedule-changes/:changeId/approvals', async (c) => {
    const job = requireJob(c);
    const change = await requireChange(c, job);
    return idempotent(c, {}, async () => {
      await scheduler.store.approveChange(change.id, c.get('principal').subject, d.clock.now());
      return { status: 201, body: await scheduler.store.getChange(change.id) };
    });
  });

  app.post('/v1/jobs/:job/schedule-changes/:changeId/rejections', async (c) => {
    const job = requireJob(c);
    const change = await requireChange(c, job);
    const r = await readJson(c, 'JobControlRequest');
    if (!r.ok) return r.res;
    return idempotent(c, r.body, async () => ({ status: 201, body: await scheduler.store.rejectChange(change.id, c.get('principal').subject, d.clock.now(), r.body.reason.trim()) }));
  });

  // How far behind the relay is, per module's outbox, with its dead letters (ADR 0008, 0037).
  app.get('/v1/relay-status', async (c) => {
    const dead = await scheduler.store.deadLetters();
    const sources = d.relay ? await d.relay.status() : [];
    return send(c, {
      checkedAt: d.clock.now(),
      sources: sources.map((s) => ({ ...s, deadLetters: dead.filter((x) => x.source === s.name).length })),
    });
  });

  app.get('/v1/relay-dead-letters', async (c) =>
    sendPage(
      c,
      (await scheduler.store.deadLetters()).map((x) => ({ id: `${x.source}:${x.eventId}`, ...x })),
    ),
  );

  app.post('/v1/relay-dead-letters/:deadLetter/retries', async (c) => {
    const id = c.req.param('deadLetter');
    const at = id.indexOf(':');
    const [source, eventId] = [id.slice(0, at), id.slice(at + 1)];
    return idempotent(c, {}, async () => {
      const had = d.relay ? await d.relay.retryDeadLetter(source, eventId) : await scheduler.store.removeDeadLetter(source, eventId);
      if (!had) throw new JobError('not_found', `Dead letter ${id} does not exist`);
      return { status: 204, body: null };
    });
  });

  /**
   * The old run operations (ADR 0037): the same jobs, one run per market in the
   * caller's scope, kept in the history as 'api', joined into the response they
   * always gave. A domain error from a market is answered as before.
   */
  const runForCaller = async (c: Context<Env>, job: string, dryRun: boolean) => {
    const runner = byName.get(job)!;
    const fulls: unknown[] = [];
    let failure: unknown;
    for (const market of await scopedMarkets(c)) {
      const run = await scheduler.run(scheduler.job(job)!, market, { trigger: 'api', by: c.get('principal').subject, dryRun }, async (ctx) => {
        try {
          const full = await runner.execute(ctx);
          fulls.push(full);
          return runner.summarize(full);
        } catch (e) {
          failure = e;
          throw e;
        }
      });
      if (failure) throw failure;
      if (!run || run.status === 'skipped') throw new JobError('conflict', `${job} is running in ${market} on another server`);
    }
    return runner.join(fulls, { dryRun, onDate: marketDate(undefined, d.clock.now()) });
  };
  const notBound = (c: Context<Env>) => {
    const scope = c.get('scope');
    return !!(scope.clinicId || scope.policyIds);
  };

  app.post('/v1/application-expiry-runs', async (c) => {
    if (notBound(c)) return problem(c, 403, 'Not permitted', 'A role bound to a clinic or to policies cannot run this');
    return send(c, await runForCaller(c, 'policies.application-expiry', false));
  });

  app.post('/v1/offer-expiry-runs', async (c) => {
    if (notBound(c)) return problem(c, 403, 'Not permitted', 'A role bound to a clinic or to policies cannot run this');
    return send(c, await runForCaller(c, 'policies.offer-expiry', false));
  });

  app.post('/v1/policy-proposal-expiry-runs', async (c) => {
    if (notBound(c)) return problem(c, 403, 'Not permitted', 'A role bound to a clinic or to policies cannot run this');
    return send(c, await runForCaller(c, 'policies.proposal-expiry', false));
  });

  app.post('/v1/renewal-runs', async (c) => {
    const r = await readJson(c, 'RenewalRunRequest');
    if (!r.ok) return r.res;
    if (notBound(c)) return problem(c, 403, 'Not permitted', 'A role bound to a clinic or to policies cannot run renewals');
    return send(c, await runForCaller(c, 'policies.renewal', r.body.dryRun ?? false));
  });

  app.post('/v1/retention-runs', async (c) => {
    const r = await readJson(c, 'RetentionRunRequest');
    if (!r.ok) return r.res;
    return send(c, await runForCaller(c, 'parties.retention', r.body.dryRun ?? false));
  });

  return app;
}

/** A decision sequence number from the path, or null if it is not a positive integer. */
function parseSeq(raw: string): number | null {
  const seq = Number(raw);
  return Number.isInteger(seq) && seq >= 1 ? seq : null;
}

/** A Hono route as 'METHOD /path' in OpenAPI format. */
function operationKey(method: string, honoPath: string): string {
  return `${method} ${honoPath.replace(/:([A-Za-z]+)/g, '{$1}')}`;
}

/** Hono routes as 'METHOD /path' in OpenAPI format, for the contract check. */
export function implementedOperations(app: Hono<any>): string[] {
  return app.routes.filter((r) => r.path.startsWith('/v1/') && r.method !== 'ALL').map((r) => operationKey(r.method, r.path));
}

/** The first day, in UTC, that starts at or after the time: a price's day counts in [from, to) when its start does. */
export function firstDayFrom(time: string): string {
  const t = new Date(time);
  const day = t.toISOString().slice(0, 10);
  if (t.getTime() === Date.parse(`${day}T00:00:00.000Z`)) return day;
  const next = new Date(`${day}T00:00:00.000Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}
