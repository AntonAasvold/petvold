/** <pv-offers>: offers to people who are not customers yet (ADR 0047), first the open ones, with search by email address and offer number. */
import { LitElement, css, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { msg, updateWhenLocaleChanges } from '@lit/localize';
import '@awesome.me/webawesome/dist/components/tab-group/tab-group.js';
import '@awesome.me/webawesome/dist/components/tab/tab.js';
import '@awesome.me/webawesome/dist/components/input/input.js';
import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/callout/callout.js';
import { unwrap, type Api } from '../api/client.ts';
import type { components } from '../api/schema';
import '../components/data-grid.ts';
import type { Column } from '../components/data-grid.ts';
import { formatDate, formatMoney } from '../format.ts';
import { getLocale } from '../i18n.ts';
import { offerSearch, recipientLine } from '../offer-logic.ts';
import { append, emptyPager, hasMore, type Pager } from '../pager.ts';
import { navigate } from '../router.ts';
import { offerStatusLabel } from './labels.ts';

type Offer = components['schemas']['Offer'];
type Status = Offer['status'];
const TABS: (Status | 'all')[] = ['open', 'accepted', 'expired', 'withdrawn', 'all'];

@customElement('pv-offers')
export class OffersView extends LitElement {
  @property({ attribute: false }) api!: Api;
  @state() private tab: Status | 'all' = 'open';
  /** The email address searched for; while set, every status is listed. */
  @state() private email = '';
  @state() private text = '';
  @state() private searchProblem = false;
  @state() private pager: Pager<Offer> = emptyPager();
  @state() private loading = false;
  @state() private error = '';
  private request = 0;

  constructor() {
    super();
    updateWhenLocaleChanges(this);
  }

  static styles = css`
    h2 {
      margin-top: 0;
    }
    form {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-end;
      gap: var(--wa-space-s);
      margin-bottom: var(--wa-space-m);
    }
    form wa-input {
      flex: 1 1 320px;
      max-width: 480px;
    }
    wa-tab-group,
    wa-callout {
      margin-bottom: var(--wa-space-m);
    }
  `;

  connectedCallback(): void {
    super.connectedCallback();
    void this.load();
  }

  private async load() {
    if (!hasMore(this.pager) || this.loading) return;
    const id = ++this.request;
    this.loading = true;
    this.error = '';
    try {
      const query = {
        ...(this.email ? { email: this.email } : this.tab !== 'all' ? { status: this.tab } : {}),
        limit: 50,
        ...(this.pager.next ? { cursor: this.pager.next } : {}),
      };
      const page = await unwrap(this.api.GET('/v1/offers', { params: { query } }));
      if (id === this.request) this.pager = append(this.pager, page);
    } catch (e) {
      if (id === this.request) this.error = (e as { title?: string }).title ?? msg('Something went wrong.', { id: 'common.error' });
    } finally {
      if (id === this.request) this.loading = false;
    }
  }

  private reload() {
    this.pager = emptyPager();
    this.loading = false;
    void this.load();
  }

  private show(tab: Status | 'all') {
    this.tab = tab;
    this.email = '';
    this.reload();
  }

  private search(e: Event) {
    e.preventDefault();
    const s = offerSearch(this.text);
    this.searchProblem = s.kind === 'none' && this.text.trim() !== '';
    if (s.kind === 'id') return navigate(`/offers/${encodeURIComponent(s.id)}`);
    this.email = s.kind === 'email' ? s.email : '';
    this.reload();
  }

  private columns(): Column<Offer>[] {
    const lang = getLocale();
    const who = (o: Offer) => {
      const r = recipientLine(o.recipient);
      return r.kind === 'person' ? `${r.name}, ${r.email}` : r.kind === 'erased' ? msg('Erased', { id: 'offer.erased' }) : (o.partyId ?? r.partyId);
    };
    return [
      { key: 'id', header: msg('Offer', { id: 'offer.title' }), value: (o) => o.id },
      { key: 'recipient', header: msg('Recipient', { id: 'offer.recipient' }), value: who },
      { key: 'product', header: msg('Product', { id: 'policy.product' }), value: (o) => o.productVersion },
      { key: 'start', header: msg('Starts', { id: 'application.starts' }), value: (o) => formatDate(o.startDate, lang) },
      { key: 'validUntil', header: msg('Valid until', { id: 'offer.validUntil' }), value: (o) => formatDate(o.validUntil, lang) },
      { key: 'status', header: msg('Status', { id: 'claims.col.status' }), value: (o) => offerStatusLabel(o.status) },
      { key: 'premium', header: msg('Premium', { id: 'policy.premium' }), align: 'end', value: (o) => formatMoney(o.premium.amount, o.premium.currency, lang) },
    ];
  }

  render() {
    return html`
      <h2>${msg('Offers', { id: 'offers.title' })}</h2>
      <form role="search" @submit=${this.search}>
        <wa-input
          label=${msg('Email address or offer number', { id: 'offers.search' })}
          autocomplete="off"
          .value=${this.text}
          @input=${(e: Event) => (this.text = (e.target as HTMLInputElement).value)}
        ></wa-input>
        <wa-button type="submit" appearance="outlined">${msg('Search', { id: 'offers.searchButton' })}</wa-button>
      </form>
      ${this.searchProblem ? html`<wa-callout variant="danger" role="alert">${msg('Give an email address or an offer number (ofr_…).', { id: 'offers.searchProblem' })}</wa-callout>` : nothing}
      ${this.email
        ? html`<wa-callout variant="neutral" role="status"
            >${msg('Offers to', { id: 'offers.to' })} <strong>${this.email}</strong>, ${msg('every status.', { id: 'offers.everyStatus' })}
            <wa-button size="small" appearance="plain" @click=${() => ((this.text = ''), this.show(this.tab))}>${msg('Clear', { id: 'offers.clear' })}</wa-button></wa-callout
          >`
        : html`<wa-tab-group @wa-tab-show=${(e: CustomEvent<{ name: string }>) => this.show(e.detail.name as Status | 'all')}>
            ${TABS.map((t) => html`<wa-tab panel=${t} ?active=${t === this.tab}>${t === 'all' ? msg('All', { id: 'claims.all' }) : offerStatusLabel(t)}</wa-tab>`)}
          </wa-tab-group>`}
      <pv-data-grid
        .columns=${this.columns()}
        .rows=${this.pager.items}
        label=${msg('Offers', { id: 'offers.title' })}
        ?loading=${this.loading}
        ?has-more=${hasMore(this.pager) && this.pager.loaded}
        error=${this.error}
        empty-text=${msg('Nothing to show.', { id: 'common.empty' })}
        more-text=${msg('Show more', { id: 'common.more' })}
        retry-text=${msg('Try again', { id: 'common.retry' })}
        @pv-load-more=${() => this.load()}
        @pv-row-activate=${(e: CustomEvent<{ row: Offer }>) => navigate(`/offers/${encodeURIComponent(e.detail.row.id)}`)}
      ></pv-data-grid>
    `;
  }
}
