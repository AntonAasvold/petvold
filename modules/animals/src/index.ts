/**
 * The animal register (ADR 0024).
 *
 * An animal has details (species, breed, sex, name, birth date, death) that
 * change through revisions, identifiers (microchip, registration number,
 * passport) that are unique and never removed, and owners with a validity
 * period. Nothing is overwritten: a correction is a new revision with a reason,
 * and a change of owner closes the previous ownership on the day the new one starts.
 *
 * Owners are party ids (`pty_…`) from the party module (ADR 0026). With a
 * PartyPort, an owner must exist and belong to the animal's market.
 *
 * Litters (ADR 0027): animals born together, registered at once with the
 * breeder as owner from the birth date. A litter never changes.
 *
 * Events (ADR 0008, 0029): a change of owner and a death are written to an
 * outbox in the same transaction, so the policy module can propose a transfer
 * or a cancellation.
 *
 * Lookup (ADR 0025): an animal can be open for lookup by identifier, e.g. by a
 * clinic. A lookup returns a summary without owners or change history.
 */

import { marketDate, priceFieldValueProblems, sortedFieldValues, type PriceField, type PriceFieldValues } from '@petvold/common';

export type ISODate = string;

export const IDENTIFIER_TYPES = ['microchip', 'registration', 'passport'] as const;
export type IdentifierType = (typeof IDENTIFIER_TYPES)[number];

/** One revision of an animal's details. */
export interface Animal {
  id: string;
  revision: number;
  /** The market the animal is registered in. Limits who may see it (ADR 0016). Never changes. */
  market: string;
  /** Species code from the reference data. Never changes. */
  species: string;
  /** Breed code from the reference data, belonging to the species. Omitted: unknown. */
  breed?: string;
  /** Sex code from the reference data. */
  sex: string;
  neutered: boolean;
  name: string;
  birthDate: ISODate;
  deceasedOn?: ISODate;
  /** The insurer's price fields about the animal (ADR 0045), field -> value. Omitted: none. */
  fields?: PriceFieldValues;
  /** Whether a lookup by identifier, e.g. by a clinic, finds the animal (ADR 0025). */
  allowLookup: boolean;
  changedBy: string;
  changedAt: string;
  /** Why the details were corrected. Required from revision 2. */
  reason?: string;
}

export interface AnimalIdentifier {
  type: IdentifierType;
  value: string;
  addedBy: string;
  addedAt: string;
}

export interface Ownership {
  /** 1, 2, 3 … per animal. */
  seq: number;
  partyId: string;
  validFrom: ISODate;
  /** The first day the party no longer owns the animal. Omitted: the current owner. */
  validTo?: ISODate;
  recordedBy: string;
  recordedAt: string;
  reason?: string;
}

/** What a lookup shows: the current details and identifiers, without owners or change history (ADR 0025). */
export interface AnimalSummary {
  id: string;
  market: string;
  species: string;
  breed?: string;
  sex: string;
  neutered: boolean;
  name: string;
  birthDate: ISODate;
  deceasedOn?: ISODate;
  identifiers: { type: IdentifierType; value: string }[];
}

/** An animal with its current details, identifiers and every ownership. */
export interface AnimalRecord extends Animal {
  identifiers: AnimalIdentifier[];
  ownerships: Ownership[];
  /** The litter the animal was born in, if registered as one. */
  litterId?: string;
}

/** Animals born together (ADR 0027). Never changes. */
export interface Litter {
  id: string;
  market: string;
  species: string;
  birthDate: ISODate;
  /** The mother, if registered. */
  damId?: string;
  /** The father, if registered. */
  sireId?: string;
  /** The breeder: owner of every animal in the litter from the birth date. */
  breederPartyId: string;
  /** The animals in the litter, in the order they were given. */
  animalIds: string[];
  registeredBy: string;
  registeredAt: string;
}

/** One new animal in a litter, with what the store needs to register it. */
export interface NewAnimal {
  animal: Animal;
  identifiers: AnimalIdentifier[];
  owner: Ownership;
}

/** What the register tells others, e.g. the policy module (ADR 0029). */
export interface AnimalEvent {
  id: string;
  type: 'animal.ownership_changed' | 'animal.died';
  animalId: string;
  occurredAt: string;
  data: Record<string, unknown>;
  /** Its position in the module's outbox, set when read from it. Increasing, with gaps where a transaction rolled back. */
  sequence?: number;
}

export interface AnimalStore {
  get(id: string): Promise<AnimalRecord | null>;
  /** Every revision of the details, oldest first. */
  revisions(id: string): Promise<Animal[]>;
  findByIdentifier(type: IdentifierType, value: string): Promise<string | null>;
  /** Animals the party owns on the date. */
  findByOwner(partyId: string, onDate: ISODate): Promise<string[]>;
  /** Every ownership the party has or had, of any animal. */
  ownershipsOfParty(partyId: string): Promise<Ownership[]>;
  /** Stores a new animal with its first revision, identifiers and owner, all or nothing. */
  register(animal: Animal, identifiers: AnimalIdentifier[], owner: Ownership): Promise<void>;
  /** Throws AnimalConflictError unless it is the next revision. Writes `events` in the same transaction. */
  appendRevision(animal: Animal, events?: AnimalEvent[]): Promise<void>;
  /** Throws IdentifierTakenError if any animal already has it. */
  addIdentifier(animalId: string, identifier: AnimalIdentifier): Promise<void>;
  /** Stores the litter and all its animals, all or nothing. */
  registerLitter(litter: Litter, animals: NewAnimal[]): Promise<void>;
  getLitter(id: string): Promise<Litter | null>;
  /**
   * Closes ownership `closesSeq` on `next.validFrom` and adds `next`, all or nothing.
   * Throws AnimalConflictError if `closesSeq` is not the open ownership.
   * Writes `events` in the same transaction.
   */
  transfer(animalId: string, closesSeq: number, next: Ownership, events?: AnimalEvent[]): Promise<void>;
  /** Events not yet published, oldest first. */
  pendingEvents(limit: number): Promise<AnimalEvent[]>;
  markPublished(ids: string[], at: string): Promise<void>;
}

export class AnimalConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AnimalConflictError';
  }
}

export class IdentifierTakenError extends Error {
  constructor(
    public readonly identifier: { type: IdentifierType; value: string },
  ) {
    super(`The ${identifier.type} ${identifier.value} belongs to another animal`);
    this.name = 'IdentifierTakenError';
  }
}

export type AnimalErrorCode = 'not_found' | 'validation' | 'conflict';

export class AnimalError extends Error {
  constructor(
    public readonly code: AnimalErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'AnimalError';
  }
}

/** Reads reference data, e.g. the catalog's ReferenceDataStore. */
export interface ReferencePort {
  get(kind: 'species' | 'breed' | 'sex', code: string): Promise<{ active: boolean; parent?: string } | null>;
  /** The price fields (ADR 0045). Omitted: no animal can have fields. */
  priceFields?(): Promise<PriceField[]>;
}

/** Reads parties, e.g. PartyService.marketOf in the module `parties`. */
export interface PartyPort {
  /** The party's market, or null if it does not exist. */
  marketOf(partyId: string): Promise<string | null>;
}

export interface AnimalDeps {
  store: AnimalStore;
  references: ReferencePort;
  /** Omitted: owners are checked only for format. */
  parties?: PartyPort;
  clock: { now(): string };
  ids: { next(prefix: string): string };
}

export interface IdentifierInput {
  type: IdentifierType;
  value: string;
}

export interface RegisterInput {
  market: string;
  species: string;
  breed?: string;
  sex: string;
  neutered?: boolean;
  name: string;
  birthDate: ISODate;
  /** Price fields about the animal (ADR 0045). */
  fields?: PriceFieldValues;
  /** Default false: the animal is not found by a lookup until someone opens it. */
  allowLookup?: boolean;
  identifiers?: IdentifierInput[];
  owner: { partyId: string; from: ISODate };
}

export interface LitterInput {
  market: string;
  species: string;
  birthDate: ISODate;
  damId?: string;
  sireId?: string;
  breederPartyId: string;
  animals: {
    name: string;
    sex: string;
    /** Omitted: the dam's breed if both parents have the same, else unknown. */
    breed?: string;
    allowLookup?: boolean;
    identifiers?: IdentifierInput[];
  }[];
}

/** At most this many animals in one litter. */
export const MAX_LITTER_SIZE = 24;

export interface CorrectionInput {
  basedOnRevision: number;
  reason: string;
  breed?: string;
  sex: string;
  neutered: boolean;
  name: string;
  birthDate: ISODate;
  deceasedOn?: ISODate;
  allowLookup: boolean;
  /** Price fields about the animal (ADR 0045): all of them. Omitted: as before. */
  fields?: PriceFieldValues;
}

const PARTY = /^pty_[A-Za-z0-9]{1,64}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (s: unknown): s is string => typeof s === 'string' && DATE.test(s) && !Number.isNaN(Date.parse(s));

/** An identifier as stored: microchips are 15 digits (ISO 11784), other numbers upper case without extra spaces. */
export function normalizeIdentifier(i: IdentifierInput): IdentifierInput {
  if (!(IDENTIFIER_TYPES as readonly string[]).includes(i.type)) throw new AnimalError('validation', `Unknown identifier type '${i.type}'`);
  const raw = (i.value ?? '').trim();
  if (i.type === 'microchip') {
    const v = raw.replace(/[\s-]/g, '');
    if (!/^\d{15}$/.test(v)) throw new AnimalError('validation', 'A microchip number has 15 digits (ISO 11784)');
    return { type: i.type, value: v };
  }
  const v = raw.replace(/\s+/g, ' ').toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9 /.-]{0,39}$/.test(v)) throw new AnimalError('validation', `Invalid ${i.type} number`);
  return { type: i.type, value: v };
}

/** The animal as a lookup shows it. Pure. */
export function summaryOf(a: AnimalRecord): AnimalSummary {
  return {
    id: a.id,
    market: a.market,
    species: a.species,
    ...(a.breed ? { breed: a.breed } : {}),
    sex: a.sex,
    neutered: a.neutered,
    name: a.name,
    birthDate: a.birthDate,
    ...(a.deceasedOn ? { deceasedOn: a.deceasedOn } : {}),
    identifiers: a.identifiers.map((i) => ({ type: i.type, value: i.value })),
  };
}

/** The owner on a date, if any. Pure. */
export function ownerOn(ownerships: readonly Ownership[], date: ISODate): Ownership | null {
  return ownerships.find((o) => o.validFrom <= date && (!o.validTo || date < o.validTo)) ?? null;
}

export class AnimalService {
  constructor(private readonly d: AnimalDeps) {}

  async get(id: string): Promise<AnimalRecord> {
    const a = await this.d.store.get(id);
    if (!a) throw new AnimalError('not_found', `Animal ${id} does not exist`);
    return a;
  }

  async revisions(id: string): Promise<Animal[]> {
    await this.get(id);
    return this.d.store.revisions(id);
  }

  async findByIdentifier(input: IdentifierInput): Promise<AnimalRecord[]> {
    const i = normalizeIdentifier(input);
    const id = await this.d.store.findByIdentifier(i.type, i.value);
    return id ? [await this.get(id)] : [];
  }

  /** Finds an animal by identifier for a lookup: only if it is open for lookup, and only as a summary (ADR 0025). */
  async lookup(input: IdentifierInput): Promise<AnimalSummary[]> {
    return (await this.findByIdentifier(input)).filter((a) => a.allowLookup).map(summaryOf);
  }

  /**
   * When the party last owned an animal, for retention (ADR 0028): ongoing if it
   * owns one today or later, else the day the last ownership ended, else null.
   * Fits ActivitySource in the module `parties`.
   */
  async activityOf(partyId: string): Promise<{ ongoing: true } | { lastDate: ISODate } | null> {
    const owned = await this.d.store.ownershipsOfParty(partyId);
    if (owned.some((o) => !o.validTo)) return { ongoing: true };
    const last = owned.map((o) => o.validTo!).sort().at(-1);
    return last ? { lastDate: last } : null;
  }

  /** Animals the party owns today. */
  async findByOwner(partyId: string): Promise<AnimalRecord[]> {
    if (!PARTY.test(partyId)) throw new AnimalError('validation', `Invalid party id '${partyId}'`);
    // The party's market is not known here; ownership on a date in UTC is at most hours off.
    const ids = await this.d.store.findByOwner(partyId, this.today());
    return Promise.all(ids.map((id) => this.get(id)));
  }

  /**
   * Checks a registration as register would, without storing it: for an import
   * that is tried before it is loaded (ADR 0049). The owner is checked only when
   * it is a stored party: in an import it may be a party of the same run, which
   * the caller checks. Also checks that no stored animal has one of the identifiers.
   * Throws AnimalError.
   */
  async checkRegistration(input: Omit<RegisterInput, 'owner'> & { owner: { partyId?: string; from: ISODate } }): Promise<void> {
    const { identifiers } = await this.registration(input);
    for (const i of identifiers) {
      if (await this.d.store.findByIdentifier(i.type, i.value)) throw new AnimalError('conflict', `An animal with the ${i.type} ${i.value} exists already`);
    }
  }

  private async registration(input: Omit<RegisterInput, 'owner'> & { owner: { partyId?: string; from: ISODate } }) {
    if (!/^[A-Z]{2}$/.test(input.market)) throw new AnimalError('validation', `Invalid market '${input.market}'`);
    await this.reference('species', input.species);
    await this.checkDetails(input.market, input.species, input);
    const fields = await this.checkFields(input.species, input.fields);
    if (input.owner?.partyId !== undefined) {
      if (!PARTY.test(input.owner.partyId)) throw new AnimalError('validation', `Invalid party id '${input.owner.partyId}'`);
      await this.checkOwner(input.owner.partyId, input.market);
    }
    if (!isDate(input.owner?.from) || input.owner.from < input.birthDate) {
      throw new AnimalError('validation', 'The owner must be from a date on or after the birth date');
    }
    return { fields, identifiers: this.uniqueIdentifiers(input.identifiers ?? []) };
  }

  async register(input: RegisterInput, by: string): Promise<AnimalRecord> {
    if (!PARTY.test(input.owner?.partyId ?? '')) throw new AnimalError('validation', `Invalid party id '${input.owner?.partyId}'`);
    const { fields, identifiers } = await this.registration(input);
    const now = this.d.clock.now();
    const animal: Animal = {
      id: this.d.ids.next('ani'),
      revision: 1,
      market: input.market,
      species: input.species,
      ...(input.breed ? { breed: input.breed } : {}),
      sex: input.sex,
      neutered: input.neutered ?? false,
      name: input.name.trim(),
      birthDate: input.birthDate,
      ...(fields ? { fields } : {}),
      allowLookup: input.allowLookup ?? false,
      changedBy: by,
      changedAt: now,
    };
    const owner: Ownership = { seq: 1, partyId: input.owner.partyId, validFrom: input.owner.from, recordedBy: by, recordedAt: now };
    await this.d.store
      .register(
        animal,
        identifiers.map((i) => ({ ...i, addedBy: by, addedAt: now })),
        owner,
      )
      .catch(this.translate);
    return this.get(animal.id);
  }

  async getLitter(id: string): Promise<Litter> {
    const l = await this.d.store.getLitter(id);
    if (!l) throw new AnimalError('not_found', `Litter ${id} does not exist`);
    return l;
  }

  /**
   * Registers a litter: every animal at once, owned by the breeder from the birth
   * date. The parents, if given, must be registered animals of the species in the
   * same market: the dam female and the sire male, both born before the litter and
   * alive when it was born.
   */
  async registerLitter(input: LitterInput, by: string): Promise<Litter> {
    if (!/^[A-Z]{2}$/.test(input.market ?? '')) throw new AnimalError('validation', `Invalid market '${input.market}'`);
    await this.reference('species', input.species);
    if (!isDate(input.birthDate) || input.birthDate > this.today(input.market)) throw new AnimalError('validation', 'birthDate must be a date not after today');
    if (!PARTY.test(input.breederPartyId ?? '')) throw new AnimalError('validation', `Invalid party id '${input.breederPartyId}'`);
    await this.checkOwner(input.breederPartyId, input.market);
    const list = input.animals ?? [];
    if (list.length < 1 || list.length > MAX_LITTER_SIZE) throw new AnimalError('validation', `A litter has 1-${MAX_LITTER_SIZE} animals`);
    const dam = input.damId === undefined ? undefined : await this.parent(input.damId, 'female', input);
    const sire = input.sireId === undefined ? undefined : await this.parent(input.sireId, 'male', input);
    const inherited = dam?.breed && dam.breed === sire?.breed ? dam.breed : undefined;

    const now = this.d.clock.now();
    const all = list.flatMap((a) => a.identifiers ?? []).map(normalizeIdentifier);
    if (new Set(all.map((i) => `${i.type}:${i.value}`)).size !== all.length) throw new AnimalError('validation', 'An identifier is listed twice');
    const animals: NewAnimal[] = [];
    for (const a of list) {
      const breed = a.breed ?? inherited;
      await this.checkDetails(input.market, input.species, { ...a, ...(breed ? { breed } : {}), birthDate: input.birthDate });
      const animal: Animal = {
        id: this.d.ids.next('ani'),
        revision: 1,
        market: input.market,
        species: input.species,
        ...(breed ? { breed } : {}),
        sex: a.sex,
        neutered: false,
        name: a.name.trim(),
        birthDate: input.birthDate,
        allowLookup: a.allowLookup ?? false,
        changedBy: by,
        changedAt: now,
      };
      animals.push({
        animal,
        identifiers: (a.identifiers ?? []).map((i) => ({ ...normalizeIdentifier(i), addedBy: by, addedAt: now })),
        owner: { seq: 1, partyId: input.breederPartyId, validFrom: input.birthDate, recordedBy: by, recordedAt: now },
      });
    }
    const litter: Litter = {
      id: this.d.ids.next('lit'),
      market: input.market,
      species: input.species,
      birthDate: input.birthDate,
      ...(dam ? { damId: dam.id } : {}),
      ...(sire ? { sireId: sire.id } : {}),
      breederPartyId: input.breederPartyId,
      animalIds: animals.map((a) => a.animal.id),
      registeredBy: by,
      registeredAt: now,
    };
    await this.d.store.registerLitter(litter, animals).catch(this.translate);
    return this.getLitter(litter.id);
  }

  private async parent(id: string, sex: 'female' | 'male', litter: LitterInput): Promise<AnimalRecord> {
    const role = sex === 'female' ? 'dam' : 'sire';
    const p = await this.d.store.get(id);
    if (!p || p.market !== litter.market) throw new AnimalError('validation', `The ${role} ${id} does not exist in market ${litter.market}`);
    if (p.species !== litter.species) throw new AnimalError('validation', `The ${role} ${id} is not a ${litter.species}`);
    if (p.sex !== sex) throw new AnimalError('validation', `The ${role} ${id} is not ${sex}`);
    if (p.birthDate >= litter.birthDate) throw new AnimalError('validation', `The ${role} ${id} was born after the litter`);
    if (p.deceasedOn && p.deceasedOn < litter.birthDate && sex === 'female') {
      throw new AnimalError('validation', `The dam ${id} died before the litter was born`);
    }
    return p;
  }

  /** Corrects or updates the details, e.g. neutered or deceased. Species and market never change. */
  async correct(id: string, input: CorrectionInput, by: string): Promise<AnimalRecord> {
    const cur = await this.get(id);
    if (cur.revision !== input.basedOnRevision) {
      throw new AnimalError('conflict', `Animal ${id} is at revision ${cur.revision}, not ${input.basedOnRevision}`);
    }
    const reason = (input.reason ?? '').trim();
    if (!reason) throw new AnimalError('validation', 'A reason is required');
    await this.checkDetails(cur.market, cur.species, input);
    const fields = input.fields === undefined ? cur.fields : await this.checkFields(cur.species, input.fields, cur.fields);
    if (input.deceasedOn !== undefined) {
      if (!isDate(input.deceasedOn) || input.deceasedOn < input.birthDate || input.deceasedOn > this.today(cur.market)) {
        throw new AnimalError('validation', 'deceasedOn must be a date from the birth date up to today');
      }
    }
    const firstOwner = cur.ownerships[0];
    if (firstOwner && firstOwner.validFrom < input.birthDate) throw new AnimalError('validation', 'The birth date cannot be after the first owner');
    const next: Animal = {
      id,
      revision: cur.revision + 1,
      market: cur.market,
      species: cur.species,
      ...(input.breed ? { breed: input.breed } : {}),
      sex: input.sex,
      neutered: input.neutered,
      name: input.name.trim(),
      birthDate: input.birthDate,
      ...(input.deceasedOn ? { deceasedOn: input.deceasedOn } : {}),
      ...(fields ? { fields } : {}),
      allowLookup: input.allowLookup,
      changedBy: by,
      changedAt: this.d.clock.now(),
      reason,
    };
    const events: AnimalEvent[] =
      next.deceasedOn && next.deceasedOn !== cur.deceasedOn
        ? [{ id: this.d.ids.next('aev'), type: 'animal.died', animalId: id, occurredAt: next.changedAt, data: { market: cur.market, deceasedOn: next.deceasedOn } }]
        : [];
    await this.d.store.appendRevision(next, events).catch(this.translate);
    return this.get(id);
  }

  async addIdentifier(id: string, input: IdentifierInput, by: string): Promise<AnimalRecord> {
    const cur = await this.get(id);
    const i = normalizeIdentifier(input);
    if (cur.identifiers.some((x) => x.type === i.type && x.value === i.value)) return cur; // already there: a retry
    await this.d.store.addIdentifier(id, { ...i, addedBy: by, addedAt: this.d.clock.now() }).catch(this.translate);
    return this.get(id);
  }

  /** A new owner from a date. The current ownership ends that day. */
  async transfer(id: string, input: { partyId: string; from: ISODate; reason?: string }, by: string): Promise<AnimalRecord> {
    const cur = await this.get(id);
    if (!PARTY.test(input.partyId ?? '')) throw new AnimalError('validation', `Invalid party id '${input.partyId}'`);
    if (!isDate(input.from)) throw new AnimalError('validation', 'from must be YYYY-MM-DD');
    const open = cur.ownerships.find((o) => !o.validTo);
    if (!open) throw new AnimalError('conflict', `Animal ${id} has no current owner`);
    if (open.partyId === input.partyId) throw new AnimalError('conflict', `${input.partyId} already owns animal ${id}`);
    if (input.from <= open.validFrom) throw new AnimalError('validation', `The new owner must start after ${open.validFrom}`);
    if (cur.deceasedOn && input.from > cur.deceasedOn) throw new AnimalError('validation', `Animal ${id} died ${cur.deceasedOn}`);
    await this.checkOwner(input.partyId, cur.market);
    const reason = input.reason?.trim();
    const next: Ownership = {
      seq: open.seq + 1,
      partyId: input.partyId,
      validFrom: input.from,
      recordedBy: by,
      recordedAt: this.d.clock.now(),
      ...(reason ? { reason } : {}),
    };
    const event: AnimalEvent = {
      id: this.d.ids.next('aev'),
      type: 'animal.ownership_changed',
      animalId: id,
      occurredAt: next.recordedAt,
      data: { market: cur.market, fromPartyId: open.partyId, toPartyId: next.partyId, from: next.validFrom, ...(reason ? { reason } : {}) },
    };
    await this.d.store.transfer(id, open.seq, next, [event]).catch(this.translate);
    return this.get(id);
  }

  private async checkDetails(
    market: string,
    species: string,
    input: { breed?: string; sex: string; name: string; birthDate: ISODate; neutered?: boolean; allowLookup?: boolean },
  ) {
    if (input.breed !== undefined) {
      const b = await this.reference('breed', input.breed);
      if (b.parent !== species) throw new AnimalError('validation', `The breed '${input.breed}' is not a ${species} breed`);
    }
    await this.reference('sex', input.sex);
    const name = (input.name ?? '').trim();
    if (!name || name.length > 100) throw new AnimalError('validation', 'The name must be 1-100 characters');
    if (!isDate(input.birthDate) || input.birthDate > this.today(market)) throw new AnimalError('validation', 'birthDate must be a date not after today');
    if (input.neutered !== undefined && typeof input.neutered !== 'boolean') throw new AnimalError('validation', 'neutered must be true or false');
    if (input.allowLookup !== undefined && typeof input.allowLookup !== 'boolean') throw new AnimalError('validation', 'allowLookup must be true or false');
  }

  /** The owner must exist and belong to the animal's market (ADR 0026). Same answer for both, so nothing about other markets is revealed. */
  private async checkOwner(partyId: string, market: string) {
    if (!this.d.parties) return;
    if ((await this.d.parties.marketOf(partyId)) !== market) {
      throw new AnimalError('validation', `The party ${partyId} does not exist in market ${market}`);
    }
  }

  /**
   * The price fields as stored: each a field for animals of the species with a
   * value of its type (ADR 0045). A stored value may keep an inactive field or code.
   */
  private async checkFields(species: string, values: PriceFieldValues | undefined, stored?: PriceFieldValues): Promise<PriceFieldValues | undefined> {
    if (values === undefined || (typeof values === 'object' && values !== null && Object.keys(values).length === 0)) return undefined;
    const fields = new Map((await (this.d.references.priceFields?.() ?? Promise.resolve([]))).map((f) => [f.code, f]));
    const problems = priceFieldValueProblems(values, fields, 'animal', { species, ...(stored ? { stored } : {}) });
    if (problems.length > 0) throw new AnimalError('validation', problems.join('; '));
    return sortedFieldValues(values);
  }

  private async reference(kind: 'species' | 'breed' | 'sex', code: string) {
    const r = await this.d.references.get(kind, code);
    if (!r || !r.active) throw new AnimalError('validation', `The ${kind} '${code}' does not exist or is not active`);
    return r;
  }

  private uniqueIdentifiers(list: IdentifierInput[]): IdentifierInput[] {
    const out = list.map(normalizeIdentifier);
    const keys = new Set(out.map((i) => `${i.type}:${i.value}`));
    if (keys.size !== out.length) throw new AnimalError('validation', 'An identifier is listed twice');
    return out;
  }

  /** Today in the market's time zone (common), or in UTC when the market is not known. */
  private today(market?: string): ISODate {
    return marketDate(market, this.d.clock.now());
  }

  private translate = (e: unknown): never => {
    if (e instanceof IdentifierTakenError || e instanceof AnimalConflictError) throw new AnimalError('conflict', e.message);
    throw e;
  };
}

/** In-memory store, for tests and the dev server without a database. */
export class InMemoryAnimalStore implements AnimalStore {
  private litters: Litter[] = [];
  private outbox: (AnimalEvent & { publishedAt?: string })[] = [];

  async pendingEvents(limit: number) {
    return structuredClone(this.outbox.map((e, i) => ({ ...e, sequence: i + 1 })).filter((e) => !e.publishedAt).slice(0, limit)).map(({ publishedAt: _p, ...e }) => e);
  }

  async markPublished(ids: string[], at: string) {
    for (const e of this.outbox) if (ids.includes(e.id)) e.publishedAt = at;
  }
  private animals: Animal[] = [];
  private identifiers = new Map<string, AnimalIdentifier & { animalId: string }>();
  private owners: (Ownership & { animalId: string })[] = [];

  async get(id: string): Promise<AnimalRecord | null> {
    const latest = (await this.revisions(id)).at(-1);
    if (!latest) return null;
    return structuredClone({
      ...latest,
      identifiers: [...this.identifiers.values()]
        .filter((i) => i.animalId === id)
        .sort((a, b) => (a.addedAt < b.addedAt ? -1 : a.addedAt > b.addedAt ? 1 : 0))
        .map(({ animalId: _a, ...i }) => i),
      ownerships: this.owners
        .filter((o) => o.animalId === id)
        .sort((a, b) => a.seq - b.seq)
        .map(({ animalId: _a, ...o }) => o),
      ...this.litterField(id),
    });
  }

  private litterField(animalId: string): { litterId?: string } {
    const l = this.litters.find((x) => x.animalIds.includes(animalId));
    return l ? { litterId: l.id } : {};
  }

  async registerLitter(litter: Litter, animals: NewAnimal[]) {
    if (this.litters.some((l) => l.id === litter.id)) throw new AnimalConflictError(`Litter ${litter.id} exists`);
    const ids = animals.flatMap((a) => a.identifiers);
    for (const i of ids) if (this.identifiers.has(`${i.type}:${i.value}`)) throw new IdentifierTakenError(i);
    for (const a of animals) if (this.animals.some((x) => x.id === a.animal.id)) throw new AnimalConflictError(`Animal ${a.animal.id} exists`);
    for (const a of animals) await this.register(a.animal, a.identifiers, a.owner);
    this.litters.push(structuredClone(litter));
  }

  async getLitter(id: string) {
    const l = this.litters.find((x) => x.id === id);
    return l ? structuredClone(l) : null;
  }

  async revisions(id: string) {
    return structuredClone(this.animals.filter((a) => a.id === id).sort((a, b) => a.revision - b.revision));
  }

  async findByIdentifier(type: IdentifierType, value: string) {
    return this.identifiers.get(`${type}:${value}`)?.animalId ?? null;
  }

  async ownershipsOfParty(partyId: string) {
    return structuredClone(this.owners.filter((o) => o.partyId === partyId).map(({ animalId: _a, ...o }) => o));
  }

  async findByOwner(partyId: string, onDate: ISODate) {
    return [...new Set(this.owners.filter((o) => o.partyId === partyId && ownerOn([o], onDate)).map((o) => o.animalId))].sort();
  }

  async register(animal: Animal, identifiers: AnimalIdentifier[], owner: Ownership) {
    if (this.animals.some((a) => a.id === animal.id)) throw new AnimalConflictError(`Animal ${animal.id} exists`);
    for (const i of identifiers) if (this.identifiers.has(`${i.type}:${i.value}`)) throw new IdentifierTakenError(i);
    this.animals.push(structuredClone(animal));
    for (const i of identifiers) this.identifiers.set(`${i.type}:${i.value}`, { ...structuredClone(i), animalId: animal.id });
    this.owners.push({ ...structuredClone(owner), animalId: animal.id });
  }

  async appendRevision(animal: Animal, events: AnimalEvent[] = []) {
    const last = (await this.revisions(animal.id)).at(-1);
    if (!last || animal.revision !== last.revision + 1) throw new AnimalConflictError(`Animal ${animal.id} has changed`);
    if (animal.market !== last.market || animal.species !== last.species) throw new Error('Market and species never change');
    this.animals.push(structuredClone(animal));
    this.outbox.push(...structuredClone(events));
  }

  async addIdentifier(animalId: string, i: AnimalIdentifier) {
    if (this.identifiers.has(`${i.type}:${i.value}`)) throw new IdentifierTakenError(i);
    this.identifiers.set(`${i.type}:${i.value}`, { ...structuredClone(i), animalId });
  }

  async transfer(animalId: string, closesSeq: number, next: Ownership, events: AnimalEvent[] = []) {
    const open = this.owners.find((o) => o.animalId === animalId && o.seq === closesSeq && !o.validTo);
    const last = Math.max(0, ...this.owners.filter((o) => o.animalId === animalId).map((o) => o.seq));
    if (!open || next.seq !== last + 1) throw new AnimalConflictError(`The owner of animal ${animalId} has changed`);
    if (next.validFrom <= open.validFrom) throw new Error('A new ownership starts after the previous one');
    open.validTo = next.validFrom;
    this.owners.push({ ...structuredClone(next), animalId });
    this.outbox.push(...structuredClone(events));
  }
}
