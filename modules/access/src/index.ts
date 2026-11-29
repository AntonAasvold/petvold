/**
 * Role settings as versioned configuration (ADR 0020).
 *
 * The access module owns which permissions, bindings and amount limits each
 * role has in this installation. Every change is a new version with who, when
 * and why; nothing is overwritten. A change is proposed by one person and
 * becomes a version when another approves it (four eyes); only roles:sync,
 * which adds Petvold's default roles after an upgrade, stores one directly. The module does not know the permissions
 * themselves: the caller supplies a validator (e.g. the api module's).
 */

/** The smallest shape a role set has: role name -> definition with permissions. */
export type RoleSet = Record<string, { permissions: readonly string[] }>;

export interface RoleConfig<R extends RoleSet = RoleSet> {
  /** 1, 2, 3 … Version 1 is created from the installation's defaults. */
  version: number;
  roles: R;
  /** Who proposed it. */
  changedBy: string;
  /** When it came in force: when it was approved. */
  changedAt: string;
  reason: string;
  /** Who approved it; absent on version 1 and on roles:sync's versions. */
  approvedBy?: string;
}

/** A proposed change of the role settings, waiting for a second person. */
export interface RoleChange<R extends RoleSet = RoleSet> {
  id: string;
  basedOnVersion: number;
  roles: R;
  reason: string;
  proposedBy: string;
  proposedAt: string;
  status: 'pending' | 'approved' | 'rejected';
  decidedBy?: string;
  decidedAt?: string;
  /** Why it was rejected. */
  decisionReason?: string;
  /** The version it became. */
  version?: number;
}

/** Where the versions are kept. Postgres in production, in memory in tests. */
export interface RoleConfigStore<R extends RoleSet = RoleSet> {
  /** The latest version, or null before the first one is stored. */
  current(): Promise<RoleConfig<R> | null>;
  /** All versions, oldest first. */
  versions(): Promise<RoleConfig<R>[]>;
  /**
   * Appends a version. Throws VersionConflictError unless `config.version` is
   * exactly one more than the current version (1 when there is none).
   */
  append(config: RoleConfig<R>): Promise<void>;
  /** Stores a proposed change. Throws ChangeConflictError if one is already pending. */
  proposeChange(c: RoleChange<R>): Promise<void>;
  getChange(id: string): Promise<RoleChange<R> | null>;
  /** The changes, newest first. */
  changes(limit: number): Promise<RoleChange<R>[]>;
  /**
   * Appends the version and marks the change approved with it, in one step.
   * Throws ChangeConflictError if the change is not pending, and
   * VersionConflictError if the version is not the next one.
   */
  approveChange(id: string, config: RoleConfig<R>): Promise<RoleChange<R>>;
  /** Marks a pending change rejected. Throws ChangeConflictError if it is not pending. */
  rejectChange(id: string, by: string, at: string, reason: string): Promise<RoleChange<R>>;
}

export class ChangeConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ChangeConflictError';
  }
}

export class VersionConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VersionConflictError';
  }
}

export type AccessErrorCode = 'validation' | 'conflict' | 'forbidden' | 'not_found';

export class AccessError extends Error {
  constructor(
    public readonly code: AccessErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'AccessError';
  }
}

export interface ChangeRolesCommand<R extends RoleSet> {
  roles: R;
  /** The version the change was made from. Another version in between gives 'conflict'. */
  basedOnVersion: number;
  changedBy: string;
  /** The roles of the one making the change. None of them may change. */
  callerRoles: readonly string[];
  reason: string;
}

export interface ProposeRolesCommand<R extends RoleSet> {
  roles: R;
  basedOnVersion: number;
  proposedBy: string;
  /** The roles of the proposer. None of them may change. */
  callerRoles: readonly string[];
  reason: string;
}

export interface AccessServiceDeps<R extends RoleSet> {
  store: RoleConfigStore<R>;
  clock: { now(): string };
  ids?: { next(prefix: string): string };
  /** Throws if the role set is invalid, e.g. an unknown permission. */
  validate(roles: R): void;
  /** Version 1, used the first time the installation starts. */
  defaults: R;
}

export class AccessService<R extends RoleSet = RoleSet> {
  constructor(private readonly d: AccessServiceDeps<R>) {}

  /** The role settings in force. Creates version 1 from the defaults if there is none. */
  async current(): Promise<RoleConfig<R>> {
    const now = await this.d.store.current();
    if (now) return now;
    this.d.validate(this.d.defaults);
    const first: RoleConfig<R> = {
      version: 1,
      roles: this.d.defaults,
      changedBy: 'petvold',
      changedAt: this.d.clock.now(),
      reason: 'Default roles at installation',
    };
    try {
      await this.d.store.append(first);
      return first;
    } catch (e) {
      // Another instance created version 1 at the same time.
      if (e instanceof VersionConflictError) return (await this.d.store.current())!;
      throw e;
    }
  }

  async versions(): Promise<RoleConfig<R>[]> {
    await this.current();
    return this.d.store.versions();
  }

  /** Checks a role set against the version in force: a reason, valid roles, no newer version, and none of the caller's roles touched. */
  private async check(roles: R, basedOnVersion: number, reasonIn: string, callerRoles: readonly string[], who: 'change' | 'approve'): Promise<{ now: RoleConfig<R>; reason: string }> {
    const reason = reasonIn.trim();
    if (!reason) throw new AccessError('validation', 'A change of the roles needs a reason');
    try {
      this.d.validate(roles);
    } catch (e) {
      throw new AccessError('validation', (e as Error).message);
    }
    const now = await this.current();
    if (basedOnVersion !== now.version) {
      throw new AccessError('conflict', `The roles have changed since version ${basedOnVersion}; the current version is ${now.version}${who === 'approve' ? '. Reject the change and propose it again' : ''}`);
    }
    const touched = callerRoles.filter((r) => !sameDefinition(now.roles[r], roles[r]));
    if (touched.length) {
      throw new AccessError('forbidden', who === 'approve' ? `You cannot approve a change of a role you hold yourself: ${touched.join(', ')}` : `You cannot change a role you hold yourself: ${touched.join(', ')}`);
    }
    return { now, reason };
  }

  /** Proposes a change of the whole role set; nothing changes until another person approves it. */
  async propose(cmd: ProposeRolesCommand<R>): Promise<RoleChange<R>> {
    const { reason } = await this.check(cmd.roles, cmd.basedOnVersion, cmd.reason, cmd.callerRoles, 'change');
    const change: RoleChange<R> = {
      id: this.d.ids?.next('rch') ?? `rch_${crypto.randomUUID().replaceAll('-', '')}`,
      basedOnVersion: cmd.basedOnVersion,
      roles: cmd.roles,
      reason,
      proposedBy: cmd.proposedBy,
      proposedAt: this.d.clock.now(),
      status: 'pending',
    };
    try {
      await this.d.store.proposeChange(change);
    } catch (e) {
      if (e instanceof ChangeConflictError) throw new AccessError('conflict', 'A change of the roles is already waiting for approval');
      throw e;
    }
    return change;
  }

  private async pending(id: string): Promise<RoleChange<R>> {
    const c = await this.d.store.getChange(id);
    if (!c) throw new AccessError('not_found', `No change ${id}`);
    if (c.status !== 'pending') throw new AccessError('conflict', `The change is ${c.status} already`);
    return c;
  }

  /** Approves a change, by someone other than the proposer who holds none of the roles it touches. It is in force at once. */
  async approve(cmd: { id: string; approvedBy: string; callerRoles: readonly string[] }): Promise<RoleChange<R>> {
    const c = await this.pending(cmd.id);
    if (c.proposedBy === cmd.approvedBy) throw new AccessError('forbidden', 'The one who proposed a change cannot approve it');
    const { now } = await this.check(c.roles, c.basedOnVersion, c.reason, cmd.callerRoles, 'approve');
    const next: RoleConfig<R> = { version: now.version + 1, roles: c.roles, changedBy: c.proposedBy, changedAt: this.d.clock.now(), reason: c.reason, approvedBy: cmd.approvedBy };
    try {
      return await this.d.store.approveChange(c.id, next);
    } catch (e) {
      if (e instanceof VersionConflictError) throw new AccessError('conflict', 'Someone else changed the roles at the same time');
      if (e instanceof ChangeConflictError) throw new AccessError('conflict', 'The change was decided at the same time');
      throw e;
    }
  }

  /** Rejects a change with a reason; the proposer may withdraw their own this way. */
  async reject(cmd: { id: string; rejectedBy: string; reason: string }): Promise<RoleChange<R>> {
    const reason = cmd.reason.trim();
    if (!reason) throw new AccessError('validation', 'A rejection needs a reason');
    await this.pending(cmd.id);
    try {
      return await this.d.store.rejectChange(cmd.id, cmd.rejectedBy, this.d.clock.now(), reason);
    } catch (e) {
      if (e instanceof ChangeConflictError) throw new AccessError('conflict', 'The change was decided at the same time');
      throw e;
    }
  }

  async getChange(id: string): Promise<RoleChange<R>> {
    const c = await this.d.store.getChange(id);
    if (!c) throw new AccessError('not_found', `No change ${id}`);
    return c;
  }

  /** The changes, newest first. */
  async changes(limit = 100): Promise<RoleChange<R>[]> {
    return this.d.store.changes(limit);
  }

  /**
   * Stores a new version at once, without a second person. Only for
   * roles:sync, which adds Petvold's default roles after an upgrade and is run
   * by whoever runs the migrations; the API proposes instead.
   */
  async change(cmd: ChangeRolesCommand<R>): Promise<RoleConfig<R>> {
    const { now, reason } = await this.check(cmd.roles, cmd.basedOnVersion, cmd.reason, cmd.callerRoles, 'change');
    const next: RoleConfig<R> = { version: now.version + 1, roles: cmd.roles, changedBy: cmd.changedBy, changedAt: this.d.clock.now(), reason };
    try {
      await this.d.store.append(next);
    } catch (e) {
      if (e instanceof VersionConflictError) throw new AccessError('conflict', 'Someone else changed the roles at the same time');
      throw e;
    }
    return next;
  }
}

function sameDefinition(a: unknown, b: unknown): boolean {
  return canonical(a) === canonical(b);
}

/** JSON with sorted keys, so that key order never counts as a change. */
function canonical(v: unknown): string {
  if (v === undefined) return 'undefined';
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v)
      .sort()
      .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v);
}

/** In-memory store, for tests and the dev server without a database. */
export class InMemoryRoleConfigStore<R extends RoleSet = RoleSet> implements RoleConfigStore<R> {
  private list: RoleConfig<R>[] = [];
  private changeList: RoleChange<R>[] = [];

  async proposeChange(c: RoleChange<R>) {
    if (this.changeList.some((x) => x.status === 'pending')) throw new ChangeConflictError('A change is already pending');
    this.changeList.push(structuredClone(c));
  }

  async getChange(id: string) {
    const c = this.changeList.find((x) => x.id === id);
    return c ? structuredClone(c) : null;
  }

  async changes(limit: number) {
    return structuredClone([...this.changeList].reverse().slice(0, limit));
  }

  async approveChange(id: string, config: RoleConfig<R>) {
    const c = this.changeList.find((x) => x.id === id);
    if (!c || c.status !== 'pending') throw new ChangeConflictError(`Change ${id} is not pending`);
    await this.append(config);
    Object.assign(c, { status: 'approved', decidedBy: config.approvedBy, decidedAt: config.changedAt, version: config.version });
    return structuredClone(c);
  }

  async rejectChange(id: string, by: string, at: string, reason: string) {
    const c = this.changeList.find((x) => x.id === id);
    if (!c || c.status !== 'pending') throw new ChangeConflictError(`Change ${id} is not pending`);
    Object.assign(c, { status: 'rejected', decidedBy: by, decidedAt: at, decisionReason: reason });
    return structuredClone(c);
  }

  async current() {
    const last = this.list.at(-1);
    return last ? structuredClone(last) : null;
  }

  async versions() {
    return structuredClone(this.list);
  }

  async append(config: RoleConfig<R>) {
    const expected = (this.list.at(-1)?.version ?? 0) + 1;
    if (config.version !== expected) throw new VersionConflictError(`Expected version ${expected}, got ${config.version}`);
    this.list.push(structuredClone(config));
  }
}
