/**
 * Rule sets as versioned data (ADR 0018, 0021).
 *
 * A rule series (e.g. 'SE-HUND-VV') has numbered versions. Each version holds
 * the product's claims rules, the calculation model and the date it applies
 * from. Lifecycle: draft -> in_review -> published -> retired. Publishing needs
 * someone other than the one who submitted it. A published version never changes.
 *
 * A tariff (ADR 0030) is a series too, with the same lifecycle: its versions
 * have a tariff calculation model, 'tariff.v1' or 'tariff.v2' (ADR 0045), and tariff content. A
 * series holds either claims rules or tariffs, never both.
 *
 * Price terms (ADR 0030) and underwriting rules (ADR 0031, 'underwriting.v1')
 * are series of their own in the same way.
 */
import { canonicalJson, sha256, type ClaimsRules, type ISODate, type RulesPort } from '@petvold/claims-core';
import {
  factCatalog,
  PRICE_TERMS_MODELS,
  TARIFF_MODELS,
  validatePriceTerms,
  validatePriceTermsV2,
  validateTariff,
  validateTariffV2,
  type FactDefinition,
  type PriceTermsContent,
  type PriceTermsV2Content,
  type TariffContent,
  type TariffRef,
  type TariffV2Content,
} from '@petvold/pricing-core';
import { UNDERWRITING_MODELS, validateUnderwriting, type UnderwritingContent, type UnderwritingRef } from '@petvold/underwriting-core';

export type RuleSetStatus = 'draft' | 'in_review' | 'published' | 'retired';

/** The rules without their version: what an author writes. A tariff series holds TariffContent instead. */
export type RuleSetContent = Omit<ClaimsRules, 'rulesVersion' | 'rulesChecksum'>;

/** Whether the calculation model is a tariff's (ADR 0030). */
export const isTariffModel = (model: string) => (TARIFF_MODELS as readonly string[]).includes(model);

/** Whether the calculation model is price terms' (ADR 0030). */
export const isPriceTermsModel = (model: string) => (PRICE_TERMS_MODELS as readonly string[]).includes(model);

/** Whether the calculation model is underwriting rules' (ADR 0031). */
export const isUnderwritingModel = (model: string) => (UNDERWRITING_MODELS as readonly string[]).includes(model);

export type SeriesKind = 'claims-rules' | 'tariff' | 'price-terms' | 'underwriting';

/** What a series holds, from its calculation model. */
export const seriesKindOf = (model: string): SeriesKind =>
  isTariffModel(model) ? 'tariff' : isPriceTermsModel(model) ? 'price-terms' : isUnderwritingModel(model) ? 'underwriting' : 'claims-rules';

const FAMILY: Record<SeriesKind, string> = { 'claims-rules': 'claims rules', tariff: 'tariffs', 'price-terms': 'price terms', underwriting: 'underwriting rules' };
const familyOf = (model: string) => FAMILY[seriesKindOf(model)];

export interface RuleSetVersion {
  series: string;
  version: number;
  status: RuleSetStatus;
  content: RuleSetContent;
  /** One of the engine's calculation models, e.g. 'vet-care.v1'. */
  calculationModel: string;
  /** The first treatment date the version applies to. */
  effectiveFrom: ISODate;
  /** sha256 over content, calculation model and effectiveFrom. Set when submitted for review. */
  checksum?: string;
  /** Increases with every change, for optimistic locking. */
  revision: number;
  createdBy: string;
  createdAt: string;
  submittedBy?: string;
  submittedAt?: string;
  publishedBy?: string;
  publishedAt?: string;
  retiredBy?: string;
  retiredAt?: string;
  /** Why a version was returned to draft or retired. */
  note?: string;
}

export interface RuleSetStore {
  /** All versions in the series, oldest first. */
  list(series: string): Promise<RuleSetVersion[]>;
  /** Every series' name, sorted. */
  seriesNames(): Promise<string[]>;
  get(series: string, version: number): Promise<RuleSetVersion | null>;
  /** Stores a new version. Throws RuleSetConflictError if it is not the next number in the series. */
  create(v: RuleSetVersion): Promise<void>;
  /**
   * Replaces a version. Throws RuleSetConflictError if the stored revision is not
   * `v.revision - 1`, or if another published version in the series has the same effectiveFrom.
   */
  update(v: RuleSetVersion): Promise<void>;
}

export class RuleSetConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RuleSetConflictError';
  }
}

export type RuleSetErrorCode = 'not_found' | 'validation' | 'conflict' | 'forbidden';

export class RuleSetError extends Error {
  constructor(
    public readonly code: RuleSetErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'RuleSetError';
  }
}

export interface DraftInput {
  content: RuleSetContent;
  calculationModel: string;
  effectiveFrom: ISODate;
}

export interface DecisioningDeps {
  store: RuleSetStore;
  clock: { now(): string };
  /** The calculation models the engine has, e.g. Object.keys(CALCULATION_MODELS). Tariff models are always known. */
  calculationModels: readonly string[];
  /** The fact catalog with the insurer's price fields (ADR 0045), which a tariff.v2 and price-terms.v2 are checked against. Omitted: the built-in facts. */
  priceFacts?: () => Promise<FactDefinition[]>;
}

/** The checksum of a rule set version's content (ADR 0021). */
export function ruleSetChecksum(v: Pick<RuleSetVersion, 'content' | 'calculationModel' | 'effectiveFrom'>): string {
  return sha256({ content: v.content, calculationModel: v.calculationModel, effectiveFrom: v.effectiveFrom });
}

/** The rules as the claims engine uses them. */
export function toClaimsRules(v: RuleSetVersion): ClaimsRules {
  return { ...v.content, rulesVersion: `${v.series}@${v.version}`, ...(v.checksum ? { rulesChecksum: v.checksum } : {}) };
}

/** The published version in force on a date: the latest effectiveFrom not after it. */
export function inForce(versions: readonly RuleSetVersion[], onDate: ISODate): RuleSetVersion | null {
  return (
    versions
      .filter((v) => v.status === 'published' && v.effectiveFrom <= onDate)
      .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : a.effectiveFrom > b.effectiveFrom ? -1 : b.version - a.version))[0] ?? null
  );
}

const SERIES = /^[A-Z0-9][A-Z0-9-]{1,63}$/;

export class DecisioningService {
  constructor(private readonly d: DecisioningDeps) {}

  async list(series: string): Promise<RuleSetVersion[]> {
    return this.d.store.list(series);
  }

  async get(series: string, version: number): Promise<RuleSetVersion> {
    const v = await this.d.store.get(series, version);
    if (!v) throw new RuleSetError('not_found', `Rule set ${series}@${version} does not exist`);
    return v;
  }

  /**
   * Every series with what it holds and its versions' states: for a list of
   * claims rules, tariffs, price terms and underwriting rules.
   */
  async allSeries(): Promise<{ series: string; kind: SeriesKind; versions: { version: number; status: RuleSetStatus; effectiveFrom: ISODate }[] }[]> {
    return Promise.all(
      (await this.d.store.seriesNames()).map(async (series) => {
        const versions = await this.d.store.list(series);
        return {
          series,
          kind: seriesKindOf(versions[0]!.calculationModel),
          versions: versions.map((v) => ({ version: v.version, status: v.status, effectiveFrom: v.effectiveFrom })),
        };
      }),
    );
  }

  /** A new draft in the series, with the next version number. */
  async createDraft(series: string, input: DraftInput, by: string): Promise<RuleSetVersion> {
    if (!SERIES.test(series)) throw new RuleSetError('validation', `Invalid series '${series}': capital letters, digits and hyphens`);
    await this.validate(input);
    const existing = await this.d.store.list(series);
    if (existing.length && familyOf(existing[0]!.calculationModel) !== familyOf(input.calculationModel)) {
      throw new RuleSetError('validation', `The series ${series} holds ${familyOf(existing[0]!.calculationModel)}`);
    }
    const v: RuleSetVersion = {
      series,
      version: (existing.at(-1)?.version ?? 0) + 1,
      status: 'draft',
      ...input,
      revision: 1,
      createdBy: by,
      createdAt: this.d.clock.now(),
    };
    await this.d.store.create(v).catch(this.asConflict);
    return v;
  }

  /** Changes a draft. Only drafts can change. */
  async updateDraft(series: string, version: number, input: DraftInput): Promise<RuleSetVersion> {
    const v = await this.inStatus(series, version, 'draft');
    await this.validate(input);
    if (familyOf(v.calculationModel) !== familyOf(input.calculationModel)) {
      throw new RuleSetError('validation', `The series ${series} holds ${familyOf(v.calculationModel)}`);
    }
    return this.save({ ...v, ...input });
  }

  /** Locks the content for review and computes its checksum. */
  async submit(series: string, version: number, by: string): Promise<RuleSetVersion> {
    const v = await this.inStatus(series, version, 'draft');
    const { note: _note, ...rest } = v;
    return this.save({ ...rest, status: 'in_review', checksum: ruleSetChecksum(v), submittedBy: by, submittedAt: this.d.clock.now() });
  }

  /** Sends a version in review back to draft, with a reason. */
  async returnToDraft(series: string, version: number, reason: string): Promise<RuleSetVersion> {
    const v = await this.inStatus(series, version, 'in_review');
    const note = this.reason(reason);
    const { checksum: _c, submittedBy: _s, submittedAt: _a, ...rest } = v;
    return this.save({ ...rest, status: 'draft', note });
  }

  /** Publishes a version in review. Someone other than the submitter (four eyes). */
  async publish(series: string, version: number, by: string): Promise<RuleSetVersion> {
    const v = await this.inStatus(series, version, 'in_review');
    if (by === v.submittedBy) throw new RuleSetError('forbidden', 'The one who submitted a rule set cannot publish it (four eyes)');
    if (ruleSetChecksum(v) !== v.checksum) throw new RuleSetError('conflict', 'The content does not match its checksum');
    return this.save({ ...v, status: 'published', publishedBy: by, publishedAt: this.d.clock.now() });
  }

  /** Takes a published version out of use for new assessments. Stored decisions keep their rules. */
  async retire(series: string, version: number, by: string, reason: string): Promise<RuleSetVersion> {
    const v = await this.inStatus(series, version, 'published');
    return this.save({ ...v, status: 'retired', retiredBy: by, retiredAt: this.d.clock.now(), note: this.reason(reason) });
  }

  /** The rules in force in a series on a date, as the claims engine uses them. */
  async rulesInForce(series: string, onDate: ISODate): Promise<ClaimsRules | null> {
    const v = inForce(await this.d.store.list(series), onDate);
    return v && familyOf(v.calculationModel) === 'claims rules' ? toClaimsRules(v) : null;
  }

  /** The tariff in force in a series on a date (ADR 0030), with its reference for the evidence. */
  async tariffInForce(series: string, onDate: ISODate): Promise<{ content: TariffContent | TariffV2Content; ref: TariffRef } | null> {
    const v = inForce(await this.d.store.list(series), onDate);
    if (!v || !isTariffModel(v.calculationModel)) return null;
    return { content: v.content as unknown as TariffContent | TariffV2Content, ref: { series: v.series, version: v.version, checksum: v.checksum! } };
  }

  /** The price terms in force in a series on a date (ADR 0030), with their reference for the evidence. */
  async priceTermsInForce(series: string, onDate: ISODate): Promise<{ content: PriceTermsContent | PriceTermsV2Content; ref: TariffRef } | null> {
    const v = inForce(await this.d.store.list(series), onDate);
    if (!v || !isPriceTermsModel(v.calculationModel)) return null;
    return { content: v.content as unknown as PriceTermsContent | PriceTermsV2Content, ref: { series: v.series, version: v.version, checksum: v.checksum! } };
  }

  /** The underwriting rules in force in a series on a date (ADR 0031): the application date. */
  async underwritingInForce(series: string, onDate: ISODate): Promise<{ content: UnderwritingContent; ref: UnderwritingRef } | null> {
    const v = inForce(await this.d.store.list(series), onDate);
    if (!v || !isUnderwritingModel(v.calculationModel)) return null;
    return { content: v.content as unknown as UnderwritingContent, ref: { series: v.series, version: v.version, checksum: v.checksum! } };
  }

  private async inStatus(series: string, version: number, status: RuleSetStatus): Promise<RuleSetVersion> {
    const v = await this.get(series, version);
    if (v.status !== status) throw new RuleSetError('conflict', `Rule set ${series}@${version} is ${v.status}, not ${status}`);
    return v;
  }

  private async save(v: RuleSetVersion): Promise<RuleSetVersion> {
    const next = { ...v, revision: v.revision + 1 };
    await this.d.store.update(next).catch(this.asConflict);
    return next;
  }

  private reason(reason: string): string {
    const r = reason.trim();
    if (!r) throw new RuleSetError('validation', 'A reason is required');
    return r;
  }

  private asConflict = (e: unknown): never => {
    if (e instanceof RuleSetConflictError) throw new RuleSetError('conflict', e.message);
    throw e;
  };

  private async validate(input: DraftInput): Promise<void> {
    const fail = (m: string): never => {
      throw new RuleSetError('validation', m);
    };
    const c = input.content;
    if (!this.d.calculationModels.includes(input.calculationModel) && familyOf(input.calculationModel) === 'claims rules') {
      fail(`Unknown calculation model '${input.calculationModel}'`);
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.effectiveFrom) || Number.isNaN(Date.parse(input.effectiveFrom))) fail('effectiveFrom must be a date');
    const kind = seriesKindOf(input.calculationModel);
    if (kind !== 'claims-rules') {
      const errors =
        kind === 'tariff'
          ? input.calculationModel === 'tariff.v2'
            ? validateTariffV2(c as unknown as TariffV2Content, (await this.d.priceFacts?.()) ?? factCatalog())
            : validateTariff(c as unknown as TariffContent)
          : kind === 'price-terms'
            ? input.calculationModel === 'price-terms.v2'
              ? validatePriceTermsV2(c as unknown as PriceTermsV2Content, (await this.d.priceFacts?.()) ?? factCatalog())
              : validatePriceTerms(c as unknown as PriceTermsContent)
            : validateUnderwriting(c as unknown as UnderwritingContent);
      if (errors.length) fail(errors.join('; '));
      return;
    }
    if (!/^[A-Z]{2}$/.test(c.market)) fail(`Invalid market '${c.market}'`);
    if (typeof c.vatReimbursable !== 'boolean') fail('vatReimbursable must be true or false');
    if (!Number.isSafeInteger(c.autoSettleMax) || c.autoSettleMax < 0) fail('autoSettleMax must be a non-negative integer');
    if (!Array.isArray(c.nonReimbursableCategories) || c.nonReimbursableCategories.some((x) => typeof x !== 'string' || !x)) {
      fail('nonReimbursableCategories must be a list of categories');
    }
    for (const [code, group] of Object.entries(c.diagnosisGroups ?? {})) {
      if (!code || typeof group !== 'string' || !group) fail(`Diagnosis code '${code}' needs a group`);
    }
    const ir = c.informationRequest;
    if (ir !== undefined) {
      const days = (v: unknown) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 365;
      if (typeof ir !== 'object' || ir === null || !days(ir.reminderAfterDays) || !days(ir.expiresAfterDays)) {
        fail('informationRequest has reminderAfterDays and expiresAfterDays, whole days from 1 to 365');
      }
      for (const k of Object.keys(ir)) if (k !== 'reminderAfterDays' && k !== 'expiresAfterDays') fail(`Unknown field '${k}' in informationRequest`);
    }
    const known = new Set(['market', 'vatReimbursable', 'nonReimbursableCategories', 'diagnosisGroups', 'autoSettleMax', 'informationRequest']);
    for (const k of Object.keys(c)) if (!known.has(k)) fail(`Unknown field '${k}' in the rule set`);
  }
}

/**
 * The claims engine's RulesPort, reading published rule sets. `seriesFor` maps
 * a product version to its rule series, normally the product catalog's
 * `ruleSeriesOf` (ADR 0023). null: the product version is unknown, and the
 * engine answers that no rules are in force.
 */
export class DecisioningRulesPort implements RulesPort {
  constructor(
    private readonly service: DecisioningService,
    private readonly seriesFor: (productVersion: string) => string | null | Promise<string | null>,
  ) {}

  async getRules(productVersion: string, onDate: ISODate): Promise<ClaimsRules | null> {
    const series = await this.seriesFor(productVersion);
    return series ? this.service.rulesInForce(series, onDate) : null;
  }
}

/** In-memory store, for tests and the dev server without a database. */
export class InMemoryRuleSetStore implements RuleSetStore {
  private rows: RuleSetVersion[] = [];

  async list(series: string) {
    return structuredClone(this.rows.filter((r) => r.series === series).sort((a, b) => a.version - b.version));
  }

  async seriesNames() {
    return [...new Set(this.rows.map((r) => r.series))].sort();
  }

  async get(series: string, version: number) {
    const r = this.rows.find((x) => x.series === series && x.version === version);
    return r ? structuredClone(r) : null;
  }

  async create(v: RuleSetVersion) {
    const last = Math.max(0, ...this.rows.filter((r) => r.series === v.series).map((r) => r.version));
    if (v.version !== last + 1) throw new RuleSetConflictError(`Expected version ${last + 1} in ${v.series}, got ${v.version}`);
    this.rows.push(structuredClone(v));
  }

  async update(v: RuleSetVersion) {
    const i = this.rows.findIndex((r) => r.series === v.series && r.version === v.version);
    const cur = this.rows[i];
    if (!cur || cur.revision !== v.revision - 1) throw new RuleSetConflictError(`Rule set ${v.series}@${v.version} has changed`);
    if (cur.status === 'published' && (v.status !== 'retired' || canonicalJson(cur.content) !== canonicalJson(v.content))) {
      throw new Error(`A published rule set can only be retired`);
    }
    if (
      v.status === 'published' &&
      this.rows.some((r) => r.series === v.series && r.version !== v.version && r.status === 'published' && r.effectiveFrom === v.effectiveFrom)
    ) {
      throw new RuleSetConflictError(`Another published version of ${v.series} applies from ${v.effectiveFrom}`);
    }
    this.rows[i] = structuredClone(v);
  }
}
