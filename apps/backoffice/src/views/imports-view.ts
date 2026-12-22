/**
 * <pv-imports>: import of an existing book (ADR 0049). The runs, newest first,
 * and a form that sends the old system's files to be tried. Loading is done
 * from the run, by someone else.
 */
import { LitElement, css, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { msg, updateWhenLocaleChanges } from '@lit/localize';
import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/callout/callout.js';
import '@awesome.me/webawesome/dist/components/input/input.js';
import '@awesome.me/webawesome/dist/components/option/option.js';
import '@awesome.me/webawesome/dist/components/select/select.js';
import { unwrap, type Api } from '../api/client.ts';
import type { components } from '../api/schema';
import { act, type Notice } from '../actions.ts';
import '../components/data-grid.ts';
import type { Column } from '../components/data-grid.ts';
import { IdempotencyKeys } from '../decide.ts';
import { formatDateTime } from '../format.ts';
import { getLocale } from '../i18n.ts';
import { IMPORT_PARTS, mayRunImports, uploadMarkets, uploadProblems, type ImportPart } from '../import-logic.ts';
import type { Me } from '../permissions.ts';
import { navigate } from '../router.ts';
import { pvComponents } from '../styles/pv-components.ts';
import { importPartLabel, importStatusBadge, importStatusLabel } from './labels.ts';

type ImportRun = components['schemas']['ImportRun'];

@customElement('pv-imports')
export class ImportsView extends LitElement {
  @property({ attribute: false }) api!: Api;
  @property({ attribute: false }) me: Me | null = null;
  @state() private runs: ImportRun[] = [];
  @state() private loading = false;
  @state() private error = '';
  @state() private market = '';
  @state() private files: Partial<Record<ImportPart, File>> = {};
  @state() private problems: string[] = [];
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
      h1 {
        margin: 0;
        font: 700 36px/1.1 var(--font-display);
        letter-spacing: -0.02em;
      }
      .lead {
        margin: 0;
        color: var(--text-secondary);
        max-width: 70ch;
      }
      form {
        display: flex;
        flex-direction: column;
        gap: var(--space-4);
      }
      .files {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
        gap: var(--space-3) var(--space-6);
      }
      .files label {
        display: flex;
        flex-direction: column;
        gap: var(--space-1);
        font-size: 14px;
      }
      .market {
        max-width: 200px;
      }
      .pv-card__body p {
        margin: 0;
      }
    `,
  ];

  connectedCallback(): void {
    super.connectedCallback();
    const markets = uploadMarkets(this.me);
    if (!this.market) this.market = markets === 'any' ? '' : (markets[0] ?? '');
    void this.load();
  }

  private async load() {
    this.loading = true;
    this.error = '';
    try {
      this.runs = (await unwrap(this.api.GET('/v1/imports', { params: { query: { limit: 100 } } }))).items;
    } catch (e) {
      this.error = (e as { title?: string }).title ?? msg('Something went wrong.', { id: 'common.error' });
    } finally {
      this.loading = false;
    }
  }

  render() {
    return html`
      <h1>${msg('Imports', { id: 'nav.imports' })}</h1>
      <p class="lead">
        ${msg('Moves a book from the old system to Petvold (ADR 0049). The files are tried first and nothing is stored; someone else then loads the run. A row loaded before is skipped, so the same files may be sent again.', { id: 'imports.lead' })}
      </p>
      ${this.error ? html`<wa-callout variant="danger" role="alert">${this.error}</wa-callout>` : nothing} ${mayRunImports(this.me) ? this.uploadCard() : nothing}
      <section class="pv-card" aria-labelledby="runs">
        <div class="pv-card__head"><h2 class="pv-card__title" id="runs">${msg('Runs', { id: 'imports.runs' })}</h2></div>
        <pv-data-grid
          .columns=${this.columns()}
          .rows=${this.runs}
          ?loading=${this.loading}
          label=${msg('Runs', { id: 'imports.runs' })}
          empty-text=${msg('No imports yet.', { id: 'imports.none' })}
          @pv-row-activate=${(e: CustomEvent<{ row: ImportRun }>) => navigate(`/imports/${encodeURIComponent(e.detail.row.id)}`)}
        ></pv-data-grid>
      </section>
    `;
  }

  private uploadCard() {
    const markets = uploadMarkets(this.me);
    return html`<section class="pv-card pv-card--strong" aria-labelledby="try">
      <div class="pv-card__head"><h2 class="pv-card__title" id="try">${msg('Try files', { id: 'imports.try' })}</h2></div>
      <form class="pv-card__body" @submit=${this.submit} novalidate>
        <p>${msg('One JSON Lines file per part, with its header on the first line. Leave out the parts you do not import now.', { id: 'imports.tryHow' })}</p>
        ${markets === 'any'
          ? html`<wa-input class="market" label=${msg('Market', { id: 'claim.market' })} maxlength="2" value=${this.market} @input=${(e: Event) => (this.market = (e.target as HTMLInputElement).value.toUpperCase())}></wa-input>`
          : html`<wa-select class="market" label=${msg('Market', { id: 'claim.market' })} value=${this.market} @change=${(e: Event) => (this.market = (e.target as HTMLSelectElement).value)}>
              ${markets.map((m) => html`<wa-option value=${m}>${m}</wa-option>`)}
            </wa-select>`}
        ${this.problems.includes('market') ? html`<wa-callout variant="danger" role="alert">${msg('Give the market, two capital letters.', { id: 'imports.marketProblem' })}</wa-callout>` : nothing}
        <div class="files">
          ${IMPORT_PARTS.map(
            (p) => html`<label>
              <span>${importPartLabel(p)} <span class="pv-mono">${p}</span></span>
              <input type="file" name=${p} accept=".jsonl,.ndjson,.json,application/jsonl,text/plain" @change=${(e: Event) => this.pick(p, (e.target as HTMLInputElement).files?.[0])} />
            </label>`,
          )}
        </div>
        ${this.problems.includes('files') ? html`<wa-callout variant="danger" role="alert">${msg('Choose at least one file.', { id: 'imports.filesProblem' })}</wa-callout>` : nothing}
        ${this.notice ? html`<wa-callout variant=${this.notice.variant} role=${this.notice.variant === 'danger' ? 'alert' : 'status'}>${this.notice.text}</wa-callout>` : nothing}
        <div><wa-button type="submit" variant="brand" ?loading=${this.busy}>${msg('Try the files', { id: 'imports.submit' })}</wa-button></div>
      </form>
    </section>`;
  }

  private pick(part: ImportPart, file: File | undefined) {
    const { [part]: _old, ...rest } = this.files;
    this.files = file ? { ...rest, [part]: file } : rest;
  }

  private async submit(e: Event) {
    e.preventDefault();
    this.problems = uploadProblems(this.market, this.files);
    if (this.problems.length) return;
    const form = new FormData();
    form.append('market', this.market);
    for (const p of IMPORT_PARTS) if (this.files[p]) form.append(p, this.files[p]!);
    // A new choice of files is a new try; the same choice sent twice is one.
    const key = `try:${this.market}:${IMPORT_PARTS.map((p) => (this.files[p] ? `${p}=${this.files[p]!.name}:${this.files[p]!.size}:${this.files[p]!.lastModified}` : '')).join('|')}`;
    this.busy = true;
    let created: ImportRun | undefined;
    const { ok, notice } = await act(
      async () => {
        const r = await this.api.POST('/v1/imports', { params: { header: { 'Idempotency-Key': this.keys.for(key) } }, body: form as never, bodySerializer: (b: unknown) => b as FormData });
        created = r.data;
        return r;
      },
      () => ({ variant: 'success', text: msg('Tried. Open the run to see the result.', { id: 'imports.tried' }) }),
    );
    this.busy = false;
    this.notice = ok ? null : notice;
    if (ok && created) {
      this.keys.done(key);
      navigate(`/imports/${encodeURIComponent(created.id)}`);
    }
  }

  private columns(): Column<ImportRun>[] {
    const lang = getLocale();
    return [
      { key: 'at', header: msg('Tried', { id: 'imports.col.tried' }), value: (r) => formatDateTime(r.createdAt, lang) },
      { key: 'market', header: msg('Market', { id: 'claim.market' }), value: (r) => r.market },
      { key: 'status', header: msg('Status', { id: 'imports.col.status' }), value: (r) => html`<span class=${importStatusBadge(r.status)}>${importStatusLabel(r.status)}</span>` },
      { key: 'parts', header: msg('Parts', { id: 'imports.col.parts' }), value: (r) => r.parts.map((p) => `${importPartLabel(p.part)} ${p.rows}`).join(', ') },
      { key: 'problems', header: msg('Problems', { id: 'imports.col.problems' }), value: (r) => r.problemCount, align: 'end' },
      { key: 'by', header: msg('Tried by', { id: 'imports.col.by' }), value: (r) => r.createdBy },
      { key: 'id', header: 'Id', value: (r) => html`<span class="pv-mono">${r.id}</span>` },
    ];
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'pv-imports': ImportsView;
  }
}
