/**
 * RoleConfigStore against the schema `access` (migrations 0009 and 0071).
 * Connect with the service role `access_service`, which may read and insert
 * versions, and propose and decide changes.
 */
import type pg from 'pg';
import { ChangeConflictError, VersionConflictError, type RoleChange, type RoleConfig, type RoleConfigStore, type RoleSet } from './index.ts';

const UNIQUE_VIOLATION = '23505';
const CONFIG = 'version, roles, changed_by, changed_at, reason, approved_by';
const CHANGE = 'id, based_on_version, roles, reason, proposed_by, proposed_at, status, decided_by, decided_at, decision_reason, version';

type Queryable = Pick<pg.Pool, 'query'>;

export class PostgresRoleConfigStore<R extends RoleSet = RoleSet> implements RoleConfigStore<R> {
  constructor(private readonly pool: pg.Pool) {}

  async current(): Promise<RoleConfig<R> | null> {
    const { rows } = await this.pool.query(`select ${CONFIG} from access.role_config order by version desc limit 1`);
    return rows[0] ? toConfig<R>(rows[0]) : null;
  }

  async versions(): Promise<RoleConfig<R>[]> {
    const { rows } = await this.pool.query(`select ${CONFIG} from access.role_config order by version`);
    return rows.map((r) => toConfig<R>(r));
  }

  async append(c: RoleConfig<R>): Promise<void> {
    await insertVersion(this.pool, c);
  }

  async proposeChange(c: RoleChange<R>): Promise<void> {
    await this.pool
      .query(`insert into access.role_change (id, based_on_version, roles, reason, proposed_by, proposed_at, status) values ($1, $2, $3, $4, $5, $6, 'pending')`, [
        c.id,
        c.basedOnVersion,
        JSON.stringify(c.roles),
        c.reason,
        c.proposedBy,
        c.proposedAt,
      ])
      .catch((e: { code?: string }) => {
        if (e.code === UNIQUE_VIOLATION) throw new ChangeConflictError('A change is already pending');
        throw e;
      });
  }

  async getChange(id: string): Promise<RoleChange<R> | null> {
    const { rows } = await this.pool.query(`select ${CHANGE} from access.role_change where id = $1`, [id]);
    return rows[0] ? toChange<R>(rows[0]) : null;
  }

  async changes(limit: number): Promise<RoleChange<R>[]> {
    const { rows } = await this.pool.query(`select ${CHANGE} from access.role_change order by proposed_at desc, id desc limit $1`, [limit]);
    return rows.map((r) => toChange<R>(r));
  }

  async approveChange(id: string, config: RoleConfig<R>): Promise<RoleChange<R>> {
    const client = await this.pool.connect();
    try {
      await client.query('begin');
      const { rowCount } = await client.query(`select 1 from access.role_change where id = $1 and status = 'pending' for update`, [id]);
      if (rowCount !== 1) throw new ChangeConflictError(`Change ${id} is not pending`);
      await insertVersion(client, config);
      const { rows } = await client.query(`update access.role_change set status = 'approved', decided_by = $2, decided_at = $3, version = $4 where id = $1 returning ${CHANGE}`, [
        id,
        config.approvedBy,
        config.changedAt,
        config.version,
      ]);
      await client.query('commit');
      return toChange<R>(rows[0]);
    } catch (e) {
      await client.query('rollback');
      throw e;
    } finally {
      client.release();
    }
  }

  async rejectChange(id: string, by: string, at: string, reason: string): Promise<RoleChange<R>> {
    const { rows } = await this.pool.query(
      `update access.role_change set status = 'rejected', decided_by = $2, decided_at = $3, decision_reason = $4 where id = $1 and status = 'pending' returning ${CHANGE}`,
      [id, by, at, reason],
    );
    if (!rows[0]) throw new ChangeConflictError(`Change ${id} is not pending`);
    return toChange<R>(rows[0]);
  }
}

/** Inserts only if the version is exactly the next one. Two concurrent inserts of the same version clash on the primary key. */
async function insertVersion<R extends RoleSet>(db: Queryable, c: RoleConfig<R>): Promise<void> {
  const res = await db
    .query(
      `insert into access.role_config (version, roles, changed_by, changed_at, reason, approved_by)
       select $1, $2, $3, $4, $5, $6
       where $1 = (select coalesce(max(version), 0) + 1 from access.role_config)`,
      [c.version, JSON.stringify(c.roles), c.changedBy, c.changedAt, c.reason, c.approvedBy ?? null],
    )
    .catch((e: { code?: string }) => {
      if (e.code === UNIQUE_VIOLATION) throw new VersionConflictError(`Version ${c.version} already exists`);
      throw e;
    });
  if (res.rowCount !== 1) throw new VersionConflictError(`Version ${c.version} is not the next version`);
}

const iso = (v: Date | string) => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());

function toConfig<R extends RoleSet>(r: { version: number; roles: R; changed_by: string; changed_at: Date | string; reason: string; approved_by: string | null }): RoleConfig<R> {
  return {
    version: r.version,
    roles: r.roles,
    changedBy: r.changed_by,
    changedAt: iso(r.changed_at),
    reason: r.reason,
    ...(r.approved_by ? { approvedBy: r.approved_by } : {}),
  };
}

function toChange<R extends RoleSet>(r: Record<string, any>): RoleChange<R> {
  return {
    id: r.id,
    basedOnVersion: r.based_on_version,
    roles: r.roles,
    reason: r.reason,
    proposedBy: r.proposed_by,
    proposedAt: iso(r.proposed_at),
    status: r.status,
    ...(r.decided_by ? { decidedBy: r.decided_by } : {}),
    ...(r.decided_at ? { decidedAt: iso(r.decided_at) } : {}),
    ...(r.decision_reason ? { decisionReason: r.decision_reason } : {}),
    ...(r.version ? { version: r.version } : {}),
  };
}
