/**
 * <pv-import-detail>: one import run (ADR 0049). The parts with their rows,
 * the reconciliation against the headers' control totals, the problems per
 * line, and loading, by someone other than the one who tried the files.
 */
import { LitElement, css, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { msg, updateWhenLocaleChanges } from '@lit/localize';
import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/callout/callout.js';
import '@awesome.me/webawesome/dist/components/spinner/spinner.js';
import { unwrap, type Api, type Problem } from '../api/client.ts';
import type { components } from '../api/schema';
import { act, type Notice } from '../actions.ts';
import '../components/data-grid.ts';
import type { Column } from '../components/data-grid.ts';
import { IdempotencyKeys } from '../decide.ts';
import { formatDateTime, formatMoney } from '../format.ts';
import { getLocale } from '../i18n.ts';
import { loadBlock, reconciliationCsv, reconciliationFileName, reconciliationRows } from '../import-logic.ts';
import type { Me } from '../permissions.ts';
import { navigate } from '../router.ts';
import { pvComponents } from '../styles/pv-components.ts';
import { importMeasureLabel, importPartLabel, importStatusBadge, importStatusLabel } from './labels.ts';

type ImportRun = components['schemas']['ImportRun'];
type Part = ImportRun['parts'][number];
type ImportProblem = components['schemas']['ImportProblem'];
type Line = ReturnType<typeof reconciliationRows<components['schemas']['ImportReconciliationLine']>>[number];

@customElement('pv-import-detail')
export class ImportDetailView extends LitElement {
  @property({ attribute: false }) api!: Api;
  @property({ attribute: false }) me: Me | null = null;
  @property({ attribute: 'import-id' }) importId = '';
  @state() private run: ImportRun | null = null;
  @state() private problem: Problem | null = null;
  @state() private notice: Notice | null = null;
  @state() private busy = false;
  private keys = new IdempotencyKeys();

  constructor() {
    super();
    updateWhenLocaleChanges(this);
  }

  static styles = [
    pvComponents,
    css`
      :host {
        display: flex;
        flex-direction: column;
        gap: var(--space-6);
      }
      .crumbs {
        display: flex;
        gap: var(--space-2);
        font-size: 13px;
        color: var(--text-muted);
      }
      .crumbs a {
        color: var(--text-secondary);
      }
      .title {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--space-3);
      }
      h1 {
        margin: 0;
        font: 700 36px/1.1 var(--font-display);
        letter-spacing: -0.02em;
      }
      .facts {
        margin: 0;
        color: var(--text-secondary);
        font-size: 14px;
      }
      .pv-card__body p {
        margin: 0;
      }
      .pv-card__body {
        display: flex;
        flex-direction: column;
        gap: var(--space-3);
        align-items: flex-start;
      }
    `,
  ];

  protected updated(changed: Map<string, unknown>): void {
    if (changed.has('importId') || changed.has('api')) void this.load();
  }

  private async load() {
    this.problem = null;
    try {
      this.run = await unwrap(this.api.GET('/v1/imports/{importId}', { params: { path: { importId: this.importId } } }));
    } catch (e) {
      this.problem = e as Problem;
    }
  }

  render() {
    const crumbs = html`<nav class="crumbs" aria-label=${msg('Breadcrumb', { id: 'common.breadcrumb' })}>
      <a href="/imports" @click=${(e: Event) => (e.preventDefault(), navigate('/imports'))}>${msg('Imports', { id: 'nav.imports' })}</a>
      <span aria-hidden="true">/</span>
      <span aria-current="page">${this.importId}</span>
    </nav>`;
    if (this.problem) return html`${crumbs}<wa-callout variant="neutral">${msg('Does not exist, or lies outside what you may see.', { id: 'common.notFound' })}</wa-callout>`;
    const r = this.run;
    if (!r) return html`${crumbs}<wa-spinner></wa-spinner>`;
    const lang = getLocale();
    return html`
      ${crumbs}
      <div class="title">
        <h1>${msg('Import', { id: 'import.title' })} ${r.market}</h1>
        <span class="pv-badge pv-badge--id">${r.id}</span>
        <span class=${importStatusBadge(r.status)}>${importStatusLabel(r.status)}</span>
      </div>
      <p class="facts">
        ${msg('Tried by', { id: 'import.triedBy' })} ${r.createdBy}, ${formatDateTime(r.createdAt, lang)}${r.loadedBy
          ? html` · ${msg('loaded by', { id: 'import.loadedBy' })} ${r.loadedBy}, ${formatDateTime(r.loadedAt!, lang)}`
          : nothing}
      </p>
      ${this.notice ? html`<wa-callout variant=${this.notice.variant} role=${this.notice.variant === 'danger' ? 'alert' : 'status'}>${this.notice.text}</wa-callout>` : nothing}
      ${r.failure
        ? html`<wa-callout variant="danger" role="alert">
            ${msg('Loading stopped at', { id: 'import.stoppedAt' })} ${importPartLabel(r.failure.part)}, ${msg('line', { id: 'import.line' })} ${r.failure.line}: ${r.failure.message}
            ${msg('The rows before it are loaded. Try the same files again to go on from there.', { id: 'import.failureHow' })}
          </wa-callout>`
        : nothing}
      ${this.loadCard(r)}
      <section class="pv-card" aria-labelledby="parts">
        <div class="pv-card__head"><h2 class="pv-card__title" id="parts">${msg('Parts', { id: 'imports.col.parts' })}</h2></div>
        <pv-data-grid .columns=${this.partColumns()} .rows=${r.parts} label=${msg('Parts', { id: 'imports.col.parts' })}></pv-data-grid>
      </section>
      <section class="pv-card" aria-labelledby="rec">
        <div class="pv-card__head">
          <h2 class="pv-card__title" id="rec">${msg('Reconciliation', { id: 'import.reconciliation' })}</h2>
          <span class="pv-card__meta">${msg("The control totals of the files' headers, what the rows add up to and, once loaded, what Petvold holds for them.", { id: 'import.reconciliationMeta' })}</span>
        </div>
        <pv-data-grid
          .columns=${this.lineColumns()}
          .rows=${reconciliationRows(r.reconciliation)}
          label=${msg('Reconciliation', { id: 'import.reconciliation' })}
          empty-text=${msg('No parts with amounts in these files.', { id: 'import.noAmounts' })}
        ></pv-data-grid>
        ${r.reconciliation.length
          ? html`<div class="pv-card__body"><wa-button appearance="outlined" @click=${() => this.download(r)}>${msg('Download the reconciliation (CSV)', { id: 'import.download' })}</wa-button></div>`
          : nothing}
      </section>
      <section class="pv-card" aria-labelledby="problems">
        <div class="pv-card__head">
          <h2 class="pv-card__title" id="problems">${msg('Problems', { id: 'imports.col.problems' })}</h2>
          ${r.problemCount > r.problems.length
            ? html`<span class="pv-card__meta">${msg('Shown', { id: 'import.shown' })}: ${r.problems.length} / ${r.problemCount}</span>`
            : nothing}
        </div>
        <pv-data-grid .columns=${this.problemColumns()} .rows=${r.problems} label=${msg('Problems', { id: 'imports.col.problems' })} empty-text=${msg('No problems.', { id: 'import.noProblems' })}></pv-data-grid>
      </section>
    `;
  }

  private loadCard(r: ImportRun) {
    if (r.status !== 'validated') return nothing;
    const block = loadBlock(this.me, r);
    return html`<section class="pv-card pv-card--strong" aria-labelledby="load">
      <div class="pv-card__head"><h2 class="pv-card__title" id="load">${msg('Load', { id: 'import.load' })}</h2></div>
      <div class="pv-card__body">
        <p>
          ${msg('The files are tried again against what is stored now, then stored part by part by the modules that own them. Nothing is sent to the customers, and the open invoices get an opening entry in accounting.', { id: 'import.loadHow' })}
        </p>
        ${block === 'four-eyes'
          ? html`<p>${msg('You tried these files, so someone else loads them: four eyes.', { id: 'import.fourEyes' })}</p>`
          : block === 'right'
            ? html`<p>${msg('Loading needs the permission imports:run.', { id: 'import.noRight' })}</p>`
            : html`<wa-button variant="brand" ?loading=${this.busy} @click=${() => this.load_(r)}>${msg('Load the run', { id: 'import.submit' })}</wa-button>`}
      </div>
    </section>`;
  }

  private async load_(r: ImportRun) {
    const key = `load:${r.id}`;
    this.busy = true;
    const { ok, notice } = await act(
      () => this.api.POST('/v1/imports/{importId}/loads', { params: { path: { importId: r.id }, header: { 'Idempotency-Key': this.keys.for(key) } }, body: {} }),
      () => ({ variant: 'success', text: msg('The run is loaded. See the reconciliation.', { id: 'import.done' }) }),
    );
    this.busy = false;
    this.notice = notice;
    if (ok) this.keys.done(key);
    await this.load();
    // Loaded, failed or found invalid again: the run says which.
    if (ok && this.run && this.run.status !== 'loaded') this.notice = null;
  }

  private download(r: ImportRun) {
    const csv = reconciliationCsv(r, [
      msg('Part', { id: 'import.col.part' }),
      msg('Measure', { id: 'import.col.measure' }),
      msg('Currency', { id: 'import.col.currency' }),
      msg('Header', { id: 'import.col.declared' }),
      msg('Rows', { id: 'import.col.inFile' }),
      msg('Petvold', { id: 'import.col.stored' }),
      msg('State', { id: 'import.col.state' }),
    ]);
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = reconciliationFileName(r);
    a.click();
    URL.revokeObjectURL(url);
  }

  private partColumns(): Column<Part>[] {
    return [
      { key: 'part', header: msg('Part', { id: 'import.col.part' }), value: (p) => importPartLabel(p.part) },
      { key: 'rows', header: msg('Rows', { id: 'import.col.inFile' }), value: (p) => p.rows, align: 'end' },
      { key: 'new', header: msg('New', { id: 'import.col.new' }), value: (p) => p.new, align: 'end' },
      { key: 'unchanged', header: msg('Loaded before', { id: 'import.col.unchanged' }), value: (p) => p.unchanged, align: 'end' },
      { key: 'loaded', header: msg('Loaded now', { id: 'import.col.loaded' }), value: (p) => p.loaded ?? '–', align: 'end' },
    ];
  }

  private lineColumns(): Column<Line>[] {
    const lang = getLocale();
    const money = (v: number | undefined, c: string) => (v === undefined ? '–' : formatMoney(v, c, lang));
    return [
      { key: 'part', header: msg('Part', { id: 'import.col.part' }), value: (l) => importPartLabel(l.part) },
      { key: 'measure', header: msg('Measure', { id: 'import.col.measure' }), value: (l) => importMeasureLabel(l.measure) },
      { key: 'declared', header: msg('Header', { id: 'import.col.declared' }), value: (l) => money(l.declared, l.currency), align: 'end' },
      { key: 'inFile', header: msg('Rows', { id: 'import.col.inFile' }), value: (l) => money(l.inFile, l.currency), align: 'end' },
      { key: 'stored', header: msg('Petvold', { id: 'import.col.stored' }), value: (l) => money(l.stored, l.currency), align: 'end' },
      {
        key: 'state',
        header: msg('State', { id: 'import.col.state' }),
        value: (l) =>
          l.status === 'differs'
            ? html`<span class="pv-badge pv-badge--solid">${msg('Differs', { id: 'import.differs' })}</span>`
            : l.status === 'match'
              ? html`<span class="pv-badge">${msg('Matches', { id: 'import.matches' })}</span>`
              : html`<span class="pv-badge pv-badge--sim">${msg('Nothing to compare', { id: 'import.open' })}</span>`,
      },
    ];
  }

  private problemColumns(): Column<ImportProblem>[] {
    return [
      { key: 'part', header: msg('Part', { id: 'import.col.part' }), value: (p) => importPartLabel(p.part) },
      { key: 'line', header: msg('Line', { id: 'import.col.line' }), value: (p) => p.line, align: 'end' },
      { key: 'id', header: 'externalId', value: (p) => html`<span class="pv-mono">${p.externalId ?? '–'}</span>` },
      { key: 'message', header: msg('Problem', { id: 'import.col.problem' }), value: (p) => p.message },
    ];
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'pv-import-detail': ImportDetailView;
  }
}
