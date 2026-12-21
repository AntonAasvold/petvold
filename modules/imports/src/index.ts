/**
 * Import of an existing book (ADR 0049): files from the insurer's old system,
 * one JSON Lines file per part, tried first and loaded later by someone else.
 *
 * This module owns the runs, their files and the mapping from the old system's
 * id (externalId) to Petvold's. It does not know what a party or an animal is:
 * the caller gives a checker and a loader per part, which call the modules that
 * own them (ADR 0001). The mapping is where an imported row's source is kept,
 * so the other modules need no column for it.
 */
import { createHash } from 'node:crypto';
import type { Timestamp } from '@petvold/common';

/** The parts in the order they are loaded: a row may refer only to parts before it. */
export const IMPORT_PARTS = ['parties', 'animals', 'policies', 'payers', 'claim-history', 'limits', 'deductible-periods', 'claims'] as const;
export type ImportPart = (typeof IMPORT_PARTS)[number];

export const isImportPart = (v: unknown): v is ImportPart => typeof v === 'string' && (IMPORT_PARTS as readonly string[]).includes(v);

/** The first line of every file: which part, how many rows follow, and control totals to reconcile against. */
export interface ImportHeader {
  part: ImportPart;
  rows: number;
}

/** A row as read from a file: its line number and the object, with the old system's id. */
export interface ImportRow {
  line: number;
  externalId: string;
  data: Record<string, unknown>;
  /** sha256 of the row as it was read, to tell a rerun from a change. */
  hash: string;
}

/** What is wrong with a file or a row. Line 1 is the header. */
export interface RowProblem {
  part: ImportPart;
  line: number;
  externalId?: string;
  message: string;
}

/** invalid: the files have problems. validated: ready to load. loaded: stored in the modules. failed: loading stopped part way. */
export type ImportStatus = 'invalid' | 'validated' | 'loaded' | 'failed';

/** Per part: rows in the file, new ones, ones loaded before with the same content, and ones loaded now. */
export interface PartCount {
  part: ImportPart;
  rows: number;
  new: number;
  unchanged: number;
  loaded?: number;
}

export interface ImportRun {
  id: string;
  market: string;
  status: ImportStatus;
  parts: PartCount[];
  /** At most MAX_PROBLEMS, in file order; problemCount says how many there were. */
  problems: RowProblem[];
  problemCount: number;
  createdBy: string;
  createdAt: Timestamp;
  loadedBy?: string;
  loadedAt?: Timestamp;
  /** Why loading stopped, with the row. Rows before it stay loaded; a new run of the same files skips them. */
  failure?: RowProblem;
}

/** The old system's id of a row and the id Petvold gave it. */
export interface ImportMapping {
  part: ImportPart;
  externalId: string;
  id: string;
  importId: string;
  hash: string;
  at: Timestamp;
}

export const MAX_PROBLEMS = 500;
/** A file may not be larger than this, so a run stays in one request. Larger books are split into several runs. */
export const MAX_ROWS = 20_000;

export class ImportConflictError extends Error {}

export interface ImportsStore {
  addRun(run: ImportRun, files: { part: ImportPart; text: string }[]): Promise<void>;
  run(id: string): Promise<ImportRun | null>;
  /** Newest first. */
  runs(filter?: { market?: string }): Promise<ImportRun[]>;
  files(id: string): Promise<{ part: ImportPart; text: string }[]>;
  /** Moves a run from `from` to its new state. ImportConflictError if it is not in `from` any more. */
  finishRun(id: string, from: ImportStatus, patch: Pick<ImportRun, 'status' | 'parts'> & Partial<Pick<ImportRun, 'loadedBy' | 'loadedAt' | 'failure' | 'problems' | 'problemCount'>>): Promise<void>;
  /** ImportConflictError if the externalId of the part is mapped already. */
  addMapping(m: ImportMapping): Promise<void>;
  mapping(part: ImportPart, externalId: string): Promise<ImportMapping | null>;
  mappings(importId: string): Promise<ImportMapping[]>;
}

export class ImportError extends Error {
  constructor(
    readonly code: 'validation' | 'not_found' | 'conflict' | 'forbidden',
    message: string,
  ) {
    super(message);
  }
}

/** Resolves an old system's id in an earlier part: from this run's files, or from an earlier import. */
export interface RefResolver {
  /** Whether the row exists in the part: in these files or loaded before. */
  exists(part: ImportPart, externalId: string): Promise<boolean>;
  /** Petvold's id for it. Only while loading, for rows already loaded. */
  idOf(part: ImportPart, externalId: string): Promise<string>;
}

/** Per part: checks a row without storing anything, and stores it. */
export interface PartHandler {
  /** Problems with the row, or an empty list. Must not store anything. */
  check(row: ImportRow, refs: RefResolver, market: string): Promise<string[]>;
  /** Stores the row in the module that owns it and returns Petvold's id. */
  load(row: ImportRow, refs: RefResolver, market: string, by: string): Promise<string>;
}

export type PartHandlers = Partial<Record<ImportPart, PartHandler>>;

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/**
 * Reads the files: the header, then one JSON object per line with a unique
 * externalId. Pure. Problems are returned, never thrown.
 */
export function parseFiles(files: { part: string; text: string }[]): { rows: Map<ImportPart, ImportRow[]>; problems: RowProblem[] } {
  const rows = new Map<ImportPart, ImportRow[]>();
  const problems: RowProblem[] = [];
  const seenParts = new Set<string>();
  for (const f of files) {
    if (!isImportPart(f.part)) throw new ImportError('validation', `Unknown part '${f.part}'. Known: ${IMPORT_PARTS.join(', ')}`);
    if (seenParts.has(f.part)) throw new ImportError('validation', `The part ${f.part} is given twice`);
    seenParts.add(f.part);
    const part = f.part;
    const lines = f.text.split(/\r?\n/);
    while (lines.length && lines.at(-1)!.trim() === '') lines.pop();
    let header: ImportHeader | null = null;
    try {
      const h = JSON.parse(lines[0] ?? '');
      if (h && h.part === part && Number.isSafeInteger(h.rows) && h.rows >= 0) header = { part, rows: h.rows };
    } catch {
      // reported below
    }
    if (!header) {
      problems.push({ part, line: 1, message: `The first line must be the header {"part":"${part}","rows":<number>}` });
      rows.set(part, []);
      continue;
    }
    if (lines.length - 1 > MAX_ROWS) throw new ImportError('validation', `${part} has more than ${MAX_ROWS} rows: split it into several runs`);
    const out: ImportRow[] = [];
    const ids = new Set<string>();
    for (let i = 1; i < lines.length; i++) {
      const line = i + 1;
      const text = lines[i]!;
      let data: unknown;
      try {
        data = JSON.parse(text);
      } catch {
        problems.push({ part, line, message: 'Not valid JSON' });
        continue;
      }
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        problems.push({ part, line, message: 'A row must be a JSON object' });
        continue;
      }
      const externalId = (data as Record<string, unknown>).externalId;
      if (typeof externalId !== 'string' || !externalId.trim() || externalId.length > 100) {
        problems.push({ part, line, message: 'externalId must be text of 1 to 100 characters' });
        continue;
      }
      if (ids.has(externalId)) {
        problems.push({ part, line, externalId, message: `externalId ${externalId} is given twice in ${part}` });
        continue;
      }
      ids.add(externalId);
      out.push({ line, externalId, data: data as Record<string, unknown>, hash: sha256(text.trim()) });
    }
    if (lines.length - 1 !== header.rows) problems.push({ part, line: 1, message: `The header says ${header.rows} rows, the file has ${lines.length - 1}` });
    rows.set(part, out);
  }
  return { rows, problems };
}

export interface ImportsDeps {
  store: ImportsStore;
  clock: { now(): Timestamp };
  ids: { next(prefix: string): string };
}

export class ImportsService {
  constructor(private readonly d: ImportsDeps) {}

  /**
   * Tries the files and keeps them with the result (ADR 0049, punkt 4). Nothing
   * is stored in the other modules. A run without problems can be loaded.
   */
  async validate(market: string, files: { part: string; text: string }[], handlers: PartHandlers, by: string): Promise<ImportRun> {
    if (!/^[A-Z]{2}$/.test(market)) throw new ImportError('validation', `Invalid market '${market}'`);
    if (!files.length) throw new ImportError('validation', 'At least one file is needed');
    const checked = await this.check(market, files, handlers);
    const run: ImportRun = {
      id: this.d.ids.next('imp'),
      market,
      status: checked.problems.length ? 'invalid' : 'validated',
      parts: checked.parts,
      problems: checked.problems.slice(0, MAX_PROBLEMS),
      problemCount: checked.problems.length,
      createdBy: by,
      createdAt: this.d.clock.now(),
    };
    await this.d.store.addRun(
      run,
      files.map((f) => ({ part: f.part as ImportPart, text: f.text })),
    );
    return run;
  }

  /**
   * Loads a tried run (ADR 0049, punkt 4): by someone other than the one who tried
   * it, after trying the files again against what is stored now. Rows loaded
   * before with the same content are skipped.
   */
  async load(id: string, handlers: PartHandlers, by: string): Promise<ImportRun> {
    const run = await this.run(id);
    if (run.status !== 'validated') throw new ImportError('conflict', `Import ${id} is ${run.status}, not validated`);
    if (run.createdBy === by) throw new ImportError('forbidden', 'The one who tried the files cannot load them: four eyes (ADR 0049)');
    const files = await this.d.store.files(id);
    const checked = await this.check(run.market, files, handlers);
    if (checked.problems.length) {
      await this.d.store.finishRun(id, 'validated', { status: 'invalid', parts: checked.parts, problems: checked.problems.slice(0, MAX_PROBLEMS), problemCount: checked.problems.length });
      return this.run(id);
    }
    const ids = new Map<string, string>();
    const refs = this.resolver(checked.rows, checked.mapped, ids);
    const parts: PartCount[] = checked.parts.map((p) => ({ ...p, loaded: 0 }));
    const at = this.d.clock.now();
    for (const part of IMPORT_PARTS) {
      const handler = handlers[part];
      const count = parts.find((p) => p.part === part);
      for (const row of checked.rows.get(part) ?? []) {
        if (checked.mapped.has(`${part}:${row.externalId}`)) continue;
        let petvoldId: string;
        try {
          petvoldId = await handler!.load(row, refs, run.market, by);
        } catch (err) {
          const failure: RowProblem = { part, line: row.line, externalId: row.externalId, message: err instanceof Error ? err.message : String(err) };
          await this.d.store.finishRun(id, 'validated', { status: 'failed', parts, loadedBy: by, loadedAt: at, failure });
          return this.run(id);
        }
        await this.d.store.addMapping({ part, externalId: row.externalId, id: petvoldId, importId: id, hash: row.hash, at: this.d.clock.now() });
        ids.set(`${part}:${row.externalId}`, petvoldId);
        count!.loaded = (count!.loaded ?? 0) + 1;
      }
    }
    await this.d.store.finishRun(id, 'validated', { status: 'loaded', parts, loadedBy: by, loadedAt: at });
    return this.run(id);
  }

  async run(id: string): Promise<ImportRun> {
    const r = await this.d.store.run(id);
    if (!r) throw new ImportError('not_found', `Import ${id} does not exist`);
    return r;
  }

  runs(filter: { market?: string } = {}): Promise<ImportRun[]> {
    return this.d.store.runs(filter);
  }

  mappings(importId: string): Promise<ImportMapping[]> {
    return this.d.store.mappings(importId);
  }

  private async check(market: string, files: { part: string; text: string }[], handlers: PartHandlers) {
    const { rows, problems } = parseFiles(files);
    for (const part of rows.keys()) if (!handlers[part]) throw new ImportError('validation', `${part} cannot be imported yet`);
    // Rows loaded before: the same content is skipped, other content is a problem (rerun, not a change: ADR 0049).
    const mapped = new Map<string, ImportMapping>();
    for (const [part, list] of rows) {
      for (const row of list) {
        const m = await this.d.store.mapping(part, row.externalId);
        if (!m) continue;
        if (m.hash === row.hash) mapped.set(`${part}:${row.externalId}`, m);
        else problems.push({ part, line: row.line, externalId: row.externalId, message: `${row.externalId} was imported before with other content (import ${m.importId}). Change it in Petvold instead.` });
      }
    }
    const refs = this.resolver(rows, mapped, new Map());
    const parts: PartCount[] = [];
    for (const part of IMPORT_PARTS) {
      const list = rows.get(part);
      if (!list) continue;
      for (const row of list) {
        if (mapped.has(`${part}:${row.externalId}`)) continue;
        for (const message of await handlers[part]!.check(row, refs, market)) problems.push({ part, line: row.line, externalId: row.externalId, message });
      }
      const unchanged = list.filter((r) => mapped.has(`${part}:${r.externalId}`)).length;
      parts.push({ part, rows: list.length, new: list.length - unchanged, unchanged });
    }
    problems.sort((a, b) => IMPORT_PARTS.indexOf(a.part) - IMPORT_PARTS.indexOf(b.part) || a.line - b.line);
    return { rows, mapped, problems, parts };
  }

  /** Finds rows of earlier parts: in these files, loaded in this run, or mapped in an earlier import. */
  private resolver(rows: Map<ImportPart, ImportRow[]>, mapped: Map<string, ImportMapping>, loaded: Map<string, string>): RefResolver {
    const inFiles = new Set([...rows].flatMap(([part, list]) => list.map((r) => `${part}:${r.externalId}`)));
    return {
      exists: async (part, externalId) => inFiles.has(`${part}:${externalId}`) || !!(await this.d.store.mapping(part, externalId)),
      idOf: async (part, externalId) => {
        const key = `${part}:${externalId}`;
        const id = loaded.get(key) ?? mapped.get(key)?.id ?? (await this.d.store.mapping(part, externalId))?.id;
        if (!id) throw new ImportError('validation', `${part} ${externalId} is not loaded`);
        return id;
      },
    };
  }
}

export class InMemoryImportsStore implements ImportsStore {
  private readonly runList: ImportRun[] = [];
  private readonly fileMap = new Map<string, { part: ImportPart; text: string }[]>();
  private readonly maps = new Map<string, ImportMapping>();

  async addRun(run: ImportRun, files: { part: ImportPart; text: string }[]) {
    this.runList.push(structuredClone(run));
    this.fileMap.set(run.id, structuredClone(files));
  }

  async run(id: string) {
    const r = this.runList.find((x) => x.id === id);
    return r ? structuredClone(r) : null;
  }

  async runs(filter: { market?: string } = {}) {
    return structuredClone(this.runList.filter((r) => !filter.market || r.market === filter.market).reverse());
  }

  async files(id: string) {
    return structuredClone(this.fileMap.get(id) ?? []);
  }

  async finishRun(id: string, from: ImportStatus, patch: Parameters<ImportsStore['finishRun']>[2]) {
    const r = this.runList.find((x) => x.id === id);
    if (!r || r.status !== from) throw new ImportConflictError(`Import ${id} is not ${from}`);
    Object.assign(r, structuredClone(patch));
  }

  async addMapping(m: ImportMapping) {
    const key = `${m.part}:${m.externalId}`;
    if (this.maps.has(key)) throw new ImportConflictError(`${m.part} ${m.externalId} is imported already`);
    this.maps.set(key, { ...m });
  }

  async mapping(part: ImportPart, externalId: string) {
    const m = this.maps.get(`${part}:${externalId}`);
    return m ? { ...m } : null;
  }

  async mappings(importId: string) {
    return [...this.maps.values()].filter((m) => m.importId === importId).map((m) => ({ ...m }));
  }
}
