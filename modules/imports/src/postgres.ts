/**
 * ImportsStore against the schema `imports` (migrations 0092 to 0096). Connect with the
 * service role `imports_service`: it may insert and read, and only finish a
 * run, so a file or a mapping never changes.
 */
import type pg from 'pg';
import { ImportConflictError, type ImportMapping, type ImportPart, type ImportRun, type ImportStatus, type ImportsStore } from './index.ts';

const UNIQUE_VIOLATION = '23505';
const iso = (t: unknown) => (t instanceof Date ? t.toISOString() : new Date(String(t)).toISOString());

function run(r: Record<string, any>): ImportRun {
  return {
    id: r.import_id,
    market: r.market,
    status: r.status,
    parts: r.parts,
    problems: r.problems,
    problemCount: r.problem_count,
    reconciliation: r.reconciliation,
    createdBy: r.created_by,
    createdAt: iso(r.created_at),
    ...(r.loaded_by ? { loadedBy: r.loaded_by, loadedAt: iso(r.loaded_at) } : {}),
    ...(r.failure ? { failure: r.failure } : {}),
  };
}

function mapping(r: Record<string, any>): ImportMapping {
  return { part: r.part, externalId: r.external_id, id: r.id, importId: r.import_id, hash: r.hash, at: iso(r.created_at) };
}

export class PostgresImportsStore implements ImportsStore {
  constructor(private readonly pool: pg.Pool) {}

  async addRun(r: ImportRun, files: { part: ImportPart; text: string }[]) {
    const client = await this.pool.connect();
    try {
      await client.query('begin');
      await client.query(
        `insert into imports.run (import_id, market, status, parts, problems, problem_count, reconciliation, created_by, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [r.id, r.market, r.status, JSON.stringify(r.parts), JSON.stringify(r.problems), r.problemCount, JSON.stringify(r.reconciliation), r.createdBy, r.createdAt],
      );
      for (const f of files) await client.query(`insert into imports.file (import_id, part, content) values ($1, $2, $3)`, [r.id, f.part, f.text]);
      await client.query('commit');
    } catch (err) {
      await client.query('rollback');
      throw err;
    } finally {
      client.release();
    }
  }

  async run(id: string) {
    const { rows } = await this.pool.query(`select * from imports.run where import_id = $1`, [id]);
    return rows[0] ? run(rows[0]) : null;
  }

  async runs(filter: { market?: string } = {}) {
    const { rows } = await this.pool.query(`select * from imports.run where ($1::text is null or market = $1) order by created_at desc, import_id desc`, [filter.market ?? null]);
    return rows.map(run);
  }

  async files(id: string) {
    const { rows } = await this.pool.query(`select part, content from imports.file where import_id = $1 order by part`, [id]);
    return rows.map((r) => ({ part: r.part as ImportPart, text: r.content as string }));
  }

  async finishRun(id: string, from: ImportStatus, patch: Parameters<ImportsStore['finishRun']>[2]) {
    const { rowCount } = await this.pool.query(
      `update imports.run set status = $3, parts = $4, reconciliation = $10,
         problems = coalesce($5, problems), problem_count = coalesce($6, problem_count),
         loaded_by = coalesce($7, loaded_by), loaded_at = coalesce($8, loaded_at), failure = coalesce($9, failure)
       where import_id = $1 and status = $2`,
      [
        id,
        from,
        patch.status,
        JSON.stringify(patch.parts),
        patch.problems ? JSON.stringify(patch.problems) : null,
        patch.problemCount ?? null,
        patch.loadedBy ?? null,
        patch.loadedAt ?? null,
        patch.failure ? JSON.stringify(patch.failure) : null,
        JSON.stringify(patch.reconciliation),
      ],
    );
    if (rowCount !== 1) throw new ImportConflictError(`Import ${id} is not ${from}`);
  }

  async addMapping(m: ImportMapping) {
    try {
      await this.pool.query(`insert into imports.mapping (part, external_id, id, import_id, hash, created_at) values ($1, $2, $3, $4, $5, $6)`, [m.part, m.externalId, m.id, m.importId, m.hash, m.at]);
    } catch (err) {
      if ((err as { code?: string }).code === UNIQUE_VIOLATION) throw new ImportConflictError(`${m.part} ${m.externalId} is imported already`);
      throw err;
    }
  }

  async mapping(part: ImportPart, externalId: string) {
    const { rows } = await this.pool.query(`select * from imports.mapping where part = $1 and external_id = $2`, [part, externalId]);
    return rows[0] ? mapping(rows[0]) : null;
  }

  async mappings(importId: string) {
    const { rows } = await this.pool.query(`select * from imports.mapping where import_id = $1 order by created_at, part, external_id`, [importId]);
    return rows.map(mapping);
  }
}
