/**
 * <pv-policies-search>: find policies by policy, animal, party, personal number
 * or microchip, and list the ones taken out, newest first, between two days.
 */
import { LitElement, css, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { msg, updateWhenLocaleChanges } from '@lit/localize';
import '@awesome.me/webawesome/dist/components/input/input.js';
import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/callout/callout.js';
import '@awesome.me/webawesome/dist/components/badge/badge.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import { unwrap, type Api, type Problem } from '../api/client.ts';
import type { components } from '../api/schema';
import '../components/data-grid.ts';
import '../components/pv-date.ts';
import type { Column } from '../components/data-grid.ts';
import { formatDate, formatDateTime, formatMoney } from '../format.ts';
import { getLocale } from '../i18n.ts';
import { issuedQuery, parseSearch, versionOn } from '../policy-logic.ts';
import { append, emptyPager, hasMore, type Pager } from '../pager.ts';
import { navigate } from '../router.ts';
import { policyStatusLabel } from './labels.ts';
import type { Me } from '../permissions.ts';

type Policy = components['schemas']['PolicyRecord'];
const today = () => new Date().toISOString().slice(0, 10);

@customElement('pv-policies-search')
export class PoliciesSearch extends LitElement {
  @property({ attribute: false }) api!: Api;
  @property({ attribute: false }) me: Me | null = null;
  @state() private query = '';
  @state() private results: Policy[] | null = null;
  @state() private loading = false;
  @state() private message = '';
  /** The policies taken out, newest first, while no search is shown. */
  @state() private issued: Pager<Policy> = emptyPager();
  @state() private from = '';
  @state() private to = '';
  @state() private listing = false;
  @state() private listError = '';
  @state() private rangeProblem = false;
  private request = 0;

  constructor() {
    super();
    updateWhenLocaleChanges(this);
  }

  connectedCallback(): void {
    super.connectedCallback();
    window.addEventListener('pv-navigate', this.fromHistory);
    this.fromHistory();
    if (!this.results) void this.loadIssued();
  }

  private async loadIssued() {
    const range = issuedQuery(this.from, this.to);
    this.rangeProblem = range === null;
    if (!range || !hasMore(this.issued) || this.listing) return;
    const id = ++this.request;
    this.listing = true;
    this.listError = '';
    try {
      const page = await unwrap(this.api.GET('/v1/policies', { params: { query: { ...range, limit: 50, ...(this.issued.next ? { cursor: this.issued.next } : {}) } } }));
      if (id === this.request) this.issued = append(this.issued, page);
    } catch (e) {
      if (id === this.request) this.listError = (e as Problem).title ?? msg('Something went wrong.', { id: 'common.error' });
    } finally {
      if (id === this.request) this.listing = false;
    }
  }

  /** The days changed: from the first page again. */
  private range(from: string, to: string) {
    this.from = from;
    this.to = to;
    this.issued = emptyPager();
    this.listing = false;
    void this.loadIssued();
  }

  private showIssued() {
    this.results = null;
    this.message = '';
    this.query = '';
    if (!this.issued.loaded) void this.loadIssued();
  }

  disconnectedCallback(): void {
    window.removeEventListener('pv-navigate', this.fromHistory);
    super.disconnectedCallback();
  }

  /** A search from the top bar arrives in the history state, never in the address. */
  private fromHistory = () => {
    const query = (history.state as { query?: unknown } | null)?.query;
    if (typeof query !== 'string' || !query) return;
    this.query = query;
    history.replaceState(null, '');
    void this.search(new Event('submit'));
  };

  static styles = css`
    .head {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: var(--wa-space-m);
    }
    h2 {
      margin-top: 0;
    }
    form {
      display: flex;
      gap: var(--wa-space-s);
      align-items: start;
      margin-bottom: var(--wa-space-m);
      max-width: 40rem;
    }
    wa-input {
      flex: 1;
    }
    /* Level with the field, not its hint: as far down as the label above it (Web Awesome's label line and 0.5em). */
    form wa-button {
      margin-block-start: calc(var(--wa-form-control-label-line-height) * 1em + 0.5em);
    }
    h3 {
      margin-block: var(--wa-space-l) var(--wa-space-s);
    }
    .range {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-end;
      gap: var(--wa-space-s);
      margin-bottom: var(--wa-space-m);
    }
    wa-callout {
      margin-bottom: var(--wa-space-m);
    }
  `;

  private async search(e: Event) {
    e.preventDefault();
    const s = parseSearch(this.query);
    this.message = '';
    this.results = null;
    if (s.kind === 'unknown') {
      this.message = msg('Give a policy, animal or party id, a personal number or a microchip.', { id: 'policies.searchHelp' });
      return;
    }
    if (s.kind === 'policy') return navigate(`/policies/${encodeURIComponent(s.id)}`);
    this.loading = true;
    try {
      let query: { animalId: string } | { policyholderPartyId: string } | null = null;
      if (s.kind === 'animal') query = { animalId: s.id };
      if (s.kind === 'party') query = { policyholderPartyId: s.id };
      if (s.kind === 'microchip') {
        const animals = await unwrap(this.api.GET('/v1/animals', { params: { query: { microchip: s.value } } }));
        if (animals.items[0]) query = { animalId: animals.items[0].id };
      }
      if (s.kind === 'personal-number') {
        // In the body, never in the address (ADR 0026).
        const parties = await unwrap(this.api.POST('/v1/parties/searches', { body: { type: 'personal-number', country: 'SE', value: s.value } }));
        if (parties.items[0]) query = { policyholderPartyId: parties.items[0].id };
      }
      this.results = query ? (await unwrap(this.api.GET('/v1/policies', { params: { query } }))).items : [];
    } catch (err) {
      this.message = (err as Problem).title;
    } finally {
      this.loading = false;
    }
  }

  private columns(): Column<Policy>[] {
    const lang = getLocale();
    return [
      { key: 'id', header: msg('Policy', { id: 'claims.col.policy' }), value: (p) => p.id },
      { key: 'taken', header: msg('Taken out', { id: 'policies.takenOut' }), value: (p) => formatDateTime(p.createdAt, lang) },
      { key: 'animal', header: msg('Animal', { id: 'policy.animal' }), value: (p) => p.animalId },
      { key: 'holder', header: msg('Policyholder', { id: 'policy.holder' }), value: (p) => versionOn(p.versions, today())?.policyholderPartyId ?? '–' },
      { key: 'product', header: msg('Product', { id: 'policy.product' }), value: (p) => p.terms.at(-1)?.productVersion ?? '–' },
      { key: 'end', header: msg('Term ends', { id: 'policy.termEnds' }), value: (p) => (p.terms.at(-1) ? formatDate(p.terms.at(-1)!.endDate, lang) : '–') },
      {
        key: 'premium',
        header: msg('Premium', { id: 'policy.premium' }),
        align: 'end',
        value: (p) => (p.terms.at(-1) ? formatMoney(p.terms.at(-1)!.premium, p.terms.at(-1)!.currency, lang) : '–'),
      },
      {
        key: 'status',
        header: msg('Status', { id: 'claims.col.status' }),
        value: (p) => {
          const s = versionOn(p.versions, today())?.status ?? 'cancelled';
          return html`<wa-badge variant=${s === 'active' ? 'success' : 'neutral'}>${policyStatusLabel(s)}</wa-badge>`;
        },
      },
    ];
  }

  render() {
    return html`
      <div class="head">
        <h2>${msg('Policies', { id: 'policies.title' })}</h2>
        ${this.me?.permissions.includes('policies:write')
          ? html`<wa-button appearance="outlined" @click=${() => navigate('/policies/new')}><wa-icon slot="start" name="plus"></wa-icon>${msg('New policy', { id: 'sales.title' })}</wa-button>`
          : nothing}
      </div>
      <form @submit=${this.search} role="search">
        <wa-input
          label=${msg('Search', { id: 'policies.search' })}
          hint=${msg('Policy, animal or party id, personal number or microchip', { id: 'policies.searchHint' })}
          .value=${this.query}
          @input=${(e: Event) => (this.query = (e.target as HTMLInputElement).value)}
        ></wa-input>
        <wa-button type="submit" variant="brand" ?loading=${this.loading}><wa-icon slot="start" name="magnifying-glass"></wa-icon>${msg('Search', { id: 'policies.search' })}</wa-button>
      </form>
      ${this.message ? html`<wa-callout variant="neutral">${this.message}</wa-callout>` : nothing}
      ${this.results ? this.renderResults(this.results) : this.loading ? nothing : this.renderIssued()}
    `;
  }

  private open = (e: CustomEvent<{ row: Policy }>) => navigate(`/policies/${encodeURIComponent(e.detail.row.id)}`);

  private renderResults(results: Policy[]) {
    return html`<pv-data-grid
        .columns=${this.columns()}
        .rows=${results}
        label=${msg('Policies', { id: 'policies.title' })}
        empty-text=${msg('No policies found.', { id: 'policies.none' })}
        @pv-row-activate=${this.open}
      ></pv-data-grid>
      <p><wa-button size="small" appearance="plain" @click=${() => this.showIssued()}>${msg('Show the latest taken out', { id: 'policies.showLatest' })}</wa-button></p>`;
  }

  private renderIssued() {
    const value = (e: Event) => (e.target as HTMLInputElement).value;
    return html`
      <h3>${msg('Latest taken out', { id: 'policies.latest' })}</h3>
      <div class="range">
        <pv-date label=${msg('Taken out from', { id: 'policies.takenFrom' })} .value=${this.from} max=${this.to} @change=${(e: Event) => this.range(value(e), this.to)}></pv-date>
        <pv-date label=${msg('Taken out to', { id: 'policies.takenTo' })} .value=${this.to} min=${this.from} @change=${(e: Event) => this.range(this.from, value(e))}></pv-date>
        ${this.from || this.to ? html`<wa-button appearance="plain" @click=${() => this.range('', '')}>${msg('Clear', { id: 'offers.clear' })}</wa-button>` : nothing}
      </div>
      ${this.rangeProblem ? html`<wa-callout variant="danger" role="alert">${msg('The last day comes on or after the first.', { id: 'policies.rangeProblem' })}</wa-callout>` : nothing}
      <pv-data-grid
        .columns=${this.columns()}
        .rows=${this.issued.items}
        label=${msg('Latest taken out', { id: 'policies.latest' })}
        ?loading=${this.listing}
        ?has-more=${hasMore(this.issued) && this.issued.loaded}
        error=${this.listError}
        empty-text=${msg('No policies found.', { id: 'policies.none' })}
        more-text=${msg('Show more', { id: 'common.more' })}
        retry-text=${msg('Try again', { id: 'common.retry' })}
        @pv-load-more=${() => this.loadIssued()}
        @pv-row-activate=${this.open}
      ></pv-data-grid>
    `;
  }
}
