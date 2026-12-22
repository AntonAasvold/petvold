/**
 * Import of an existing book (ADR 0049): who may try and load a run, the
 * files to send, and the reconciliation as rows and as a file. Pure: no Lit,
 * no API.
 */
import { can, type Me } from './permissions.ts';

/** The parts in the order they are loaded, as the contract lists them. */
export const IMPORT_PARTS = ['parties', 'animals', 'policies', 'payers', 'claim-history', 'limits', 'deductible-periods', 'claims'] as const;
export type ImportPart = (typeof IMPORT_PARTS)[number];

export interface ReconciliationLike {
  part: string;
  measure: string;
  currency: string;
  declared?: number;
  inFile: number;
  stored?: number;
}

export interface RunLike {
  status: string;
  createdBy: string;
  reconciliation: ReconciliationLike[];
}

export const mayRunImports = (me: Me | null): boolean => can(me, 'imports:run');

/** Why the caller may not load the run, or null when they may. Four eyes: not the one who tried it (ADR 0049). */
export function loadBlock(me: Me | null, run: RunLike): 'right' | 'status' | 'four-eyes' | null {
  if (!mayRunImports(me)) return 'right';
  if (run.status !== 'validated') return 'status';
  if (run.createdBy === me!.subject) return 'four-eyes';
  return null;
}

/** What is wrong before sending: a market and at least one file. */
export function uploadProblems(market: string, files: Partial<Record<ImportPart, unknown>>): ('market' | 'files')[] {
  const out: ('market' | 'files')[] = [];
  if (!/^[A-Z]{2}$/.test(market)) out.push('market');
  if (!IMPORT_PARTS.some((p) => files[p])) out.push('files');
  return out;
}

/** The markets to choose from: the caller's own, or a free choice when they may act in every market. */
export const uploadMarkets = (me: Me | null): string[] | 'any' => (!me || me.scope.markets === '*' ? 'any' : me.scope.markets);

/**
 * How a line of the reconciliation stands: `differs` when the header and the
 * rows disagree, or Petvold holds something other than the rows once loaded.
 */
export function lineStatus(l: ReconciliationLike): 'match' | 'differs' | 'open' {
  if (l.declared !== undefined && l.declared !== l.inFile) return 'differs';
  if (l.stored !== undefined && l.stored !== l.inFile) return 'differs';
  return l.stored === undefined && l.declared === undefined ? 'open' : 'match';
}

/** The reconciliation in load order, then by measure and currency. */
export function reconciliationRows<L extends ReconciliationLike>(lines: L[]): (L & { status: ReturnType<typeof lineStatus> })[] {
  const order = (p: string) => IMPORT_PARTS.indexOf(p as ImportPart);
  return [...lines]
    .sort((a, b) => order(a.part) - order(b.part) || a.measure.localeCompare(b.measure) || a.currency.localeCompare(b.currency))
    .map((l) => ({ ...l, status: lineStatus(l) }));
}

const cell = (v: string | number | undefined) => {
  const s = v === undefined ? '' : String(v);
  return /[";\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};

/**
 * The reconciliation as a CSV file (ADR 0049, punkt 7): one line per part,
 * measure and currency, amounts in minor units as in the files, separated by
 * semicolons. `headers` are the column names in the user's language.
 */
export function reconciliationCsv(run: RunLike & { id: string; market: string }, headers: [string, string, string, string, string, string, string]): string {
  const rows = reconciliationRows(run.reconciliation).map((l) => [l.part, l.measure, l.currency, l.declared, l.inFile, l.stored, l.status]);
  return [headers, ...rows].map((r) => r.map(cell).join(';')).join('\r\n') + '\r\n';
}

export const reconciliationFileName = (run: { id: string; market: string }) => `reconciliation-${run.market}-${run.id}.csv`;
