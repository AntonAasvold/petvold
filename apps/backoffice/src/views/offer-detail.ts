/**
 * <pv-offer-detail>: an offer (ADR 0047) as the design system lays out a
 * detail page: what was offered and the price beside what can be done with it,
 * the mail and the history.
 */
import { LitElement, css, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { msg, updateWhenLocaleChanges } from '@lit/localize';
import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/callout/callout.js';
import '@awesome.me/webawesome/dist/components/spinner/spinner.js';
import '@awesome.me/webawesome/dist/components/input/input.js';
import '@awesome.me/webawesome/dist/components/textarea/textarea.js';
import { unwrap, type Api, type Problem } from '../api/client.ts';
import type { components } from '../api/schema';
import { act, type Notice } from '../actions.ts';
import '../components/event-log.ts';
import type { LogEntry } from '../components/event-log.ts';
import { pvComponents } from '../styles/pv-components.ts';
import { IdempotencyKeys } from '../decide.ts';
import { formatDate, formatDateTime, formatMoney } from '../format.ts';
import { getLocale } from '../i18n.ts';
import { customerOpenedAt, linkProblems, mayEraseOffer, mayLinkOffer, mayMakeOfferPdf, mayTakeOut, mayWithdrawOffer, recipientLine } from '../offer-logic.ts';
import { displayName } from '../party-logic.ts';
import type { Me } from '../permissions.ts';
import { navigate } from '../router.ts';
import { noticeStatusLabel, offerErasureBasisLabel, offerStatusLabel, paymentIntervalLabel, problemLabel, requestedViaLabel } from './labels.ts';

type Offer = components['schemas']['Offer'];
type NoticeRecord = components['schemas']['Notice'];
type PartyRecord = components['schemas']['PartyRecord'];

@customElement('pv-offer-detail')
export class OfferDetail extends LitElement {
  @property({ attribute: false }) api!: Api;
  @property({ attribute: false }) me: Me | null = null;
  @property({ attribute: 'offer-id' }) offerId = '';
  @state() private offer: Offer | null = null;
  @state() private problem: Problem | null = null;
  @state() private notice: Notice | null = null;
  @state() private mail: NoticeRecord | null = null;
  @state() private openedAt: string | null = null;
  @state() private customer: PartyRecord | null = null;
  @state() private busy = '';
  @state() private shown: string[] = [];
  @state() private withdrawReason = '';
  @state() private eraseReason = '';
  @state() private personalNumber = '';
  @state() private found: PartyRecord[] | null = null;
  @state() private link: { partyId: string; reason: string } = { partyId: '', reason: '' };
  private keys = new IdempotencyKeys();

  constructor() {
    super();
    updateWhenLocaleChanges(this);
  }

  static styles = [
    pvComponents,
    css`
      :host {
        display: block;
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
      a {
        color: var(--ink);
      }
      .title {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--space-3);
        margin: var(--space-2) 0 var(--space-3);
      }
      h1 {
        margin: 0;
        font: 700 36px/1.1 var(--font-display);
        letter-spacing: -0.02em;
      }
      .facts {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-2) var(--space-6);
        margin: 0 0 var(--space-8);
        padding: 0;
        list-style: none;
        font-size: 14px;
        color: var(--text-secondary);
      }
      .facts strong {
        color: var(--ink);
        font-weight: 600;
      }
      .cols {
        display: flex;
        flex-wrap: wrap;
        align-items: flex-start;
        gap: var(--space-6);
      }
      .basis {
        flex: 999 1 520px;
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: var(--space-6);
      }
      .side {
        flex: 1 1 340px;
        max-width: 420px;
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: var(--space-6);
      }
      .pv-dl__row dd {
        font-variant-numeric: tabular-nums;
      }
      .pv-card__body p {
        margin: 0;
      }
      form,
      .stack {
        display: grid;
        gap: var(--space-4);
      }
      .choices {
        display: grid;
        gap: var(--space-2);
      }
      .actions {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-2);
      }
      wa-callout {
        margin-bottom: var(--space-4);
      }
      @media (max-width: 900px) {
        .side {
          max-width: none;
        }
      }
    `,
  ];

  protected updated(changed: Map<string, unknown>): void {
    if (changed.has('offerId') || changed.has('api')) void this.load();
  }

  private async load() {
    this.problem = null;
    try {
      this.offer = await unwrap(this.api.GET('/v1/offers/{offerId}', { params: { path: { offerId: this.offerId } } }));
    } catch (e) {
      this.problem = e as Problem;
      return;
    }
    void this.loadAround();
  }

  /** The mail, whether the customer opened the PDF, and the customer by name. A missing permission only leaves them out. */
  private async loadAround() {
    const o = this.offer!;
    const pdf = o.documents?.[0];
    const [mail, links, customer] = await Promise.all([
      this.api.GET('/v1/notices', { params: { query: { offerId: o.id } } }).then((r) => (r.data?.items?.[0] as NoticeRecord | undefined) ?? null, () => null),
      pdf ? this.api.GET('/v1/documents/{documentId}/links', { params: { path: { documentId: pdf.id } } }).then((r) => r.data?.items ?? [], () => []) : Promise.resolve([]),
      o.partyId ? this.api.GET('/v1/parties/{partyId}', { params: { path: { partyId: o.partyId } } }).then((r) => (r.data as PartyRecord | undefined) ?? null, () => null) : Promise.resolve(null),
    ]);
    this.mail = mail;
    this.openedAt = customerOpenedAt(links);
    this.customer = customer;
  }

  render() {
    const crumbs = html`<nav class="crumbs" aria-label=${msg('Breadcrumb', { id: 'common.breadcrumb' })}>
      <a href="/offers" @click=${(e: Event) => (e.preventDefault(), navigate('/offers'))}>${msg('Offers', { id: 'offers.title' })}</a>
      <span aria-hidden="true">/</span>
      <span aria-current="page">${this.offerId}</span>
    </nav>`;
    if (this.problem) {
      const text = this.problem.status === 404 ? msg('Does not exist, or lies outside what you may see.', { id: 'common.notFound' }) : this.problem.title;
      return html`${crumbs}<wa-callout variant=${this.problem.status === 404 ? 'neutral' : 'danger'}>${text}</wa-callout>`;
    }
    const o = this.offer;
    if (!o) return html`${crumbs}<wa-spinner></wa-spinner>`;
    const lang = getLocale();
    const link = (href: string, text: string) => html`<a href=${href} @click=${(e: Event) => (e.preventDefault(), navigate(href))}><strong>${text}</strong></a>`;
    const r = recipientLine(o.recipient);
    const who =
      r.kind === 'person'
        ? html`<strong>${r.name}</strong>, ${r.email}`
        : r.kind === 'erased'
          ? html`<strong>${msg('Erased', { id: 'offer.erased' })}</strong>`
          : nothing;
    const accepted = o.end?.acceptedAs;
    return html`
      ${crumbs}
      <div class="title">
        <h1>${msg('Offer', { id: 'offer.title' })}${o.animal.name ? ` ${msg('for', { id: 'policy.for' })} ${o.animal.name}` : ''}</h1>
        <span class="pv-badge pv-badge--id">${o.id}</span>
        <span class="pv-badge ${o.status === 'open' ? 'pv-badge--pending' : 'pv-badge--solid'}">${offerStatusLabel(o.status)}</span>
        ${o.erasure ? html`<span class="pv-badge pv-badge--solid">${msg('Erased', { id: 'offer.erased' })}</span>` : nothing}
      </div>
      <ul class="facts">
        ${r.kind !== 'party' ? html`<li>${msg('Recipient', { id: 'offer.recipient' })}: ${who}</li>` : nothing}
        ${o.partyId ? html`<li>${msg('Customer', { id: 'offer.customer' })}: ${link(`/parties/${o.partyId}`, displayName(this.customer) || o.partyId)}</li>` : nothing}
        <li>${msg('Valid until', { id: 'offer.validUntil' })}: <strong>${formatDate(o.validUntil, lang)}</strong></li>
        <li>${msg('Asked for by', { id: 'offer.requestedVia' })}: <strong>${requestedViaLabel(o.requestedVia)}</strong></li>
        <li>${msg('Made', { id: 'offer.made' })}: <strong>${formatDateTime(o.createdAt, lang)}</strong></li>
        ${accepted?.policyId ? html`<li>${msg('Policy', { id: 'claims.col.policy' })}: ${link(`/policies/${accepted.policyId}`, accepted.policyId)}</li>` : nothing}
        ${accepted?.applicationId ? html`<li>${msg('Application', { id: 'application.title' })}: ${link(`/applications/${accepted.applicationId}`, accepted.applicationId)}</li>` : nothing}
      </ul>
      ${this.notice
        ? html`<wa-callout variant=${this.notice.variant} role=${this.notice.variant === 'danger' ? 'alert' : 'status'}
            >${this.notice.text}
            ${this.notice.reload ? html`<wa-button size="small" appearance="outlined" @click=${() => this.load()}>${msg('Reload', { id: 'common.reload' })}</wa-button>` : nothing}</wa-callout
          >`
        : nothing}
      <div class="cols">
        <div class="basis">${this.contentCard(o)} ${this.mailCard(o)}</div>
        <div class="side">
          ${mayTakeOut(this.me, o) || mayMakeOfferPdf(this.me, o) ? this.actionsCard(o) : nothing} ${mayLinkOffer(this.me, o) ? this.linkForm() : nothing}
          ${mayWithdrawOffer(this.me, o) ? this.withdrawForm() : nothing} ${mayEraseOffer(this.me, o) ? this.eraseForm(o) : nothing}
          <pv-event-log heading=${msg('History', { id: 'claim.history' })} .entries=${this.historyEntries(o)}></pv-event-log>
        </div>
      </div>
    `;
  }

  private contentCard(o: Offer) {
    const lang = getLocale();
    const row = (label: string, value: unknown, mono = false) => html`<div class="pv-dl__row"><dt>${label}</dt><dd class=${mono ? 'pv-mono' : ''}>${value}</dd></div>`;
    const a = o.animal;
    return html`<section class="pv-card" aria-labelledby="content">
      <div class="pv-card__head">
        <h2 class="pv-card__title" id="content">${msg('What was offered', { id: 'offer.content' })}</h2>
        <span class="pv-card__meta pv-mono">${o.productVersion}</span>
      </div>
      <div class="pv-card__body">
        <dl class="pv-dl">
          ${row(msg('Premium', { id: 'policy.premium' }), formatMoney(o.premium.amount, o.premium.currency, lang))}
          ${row(msg('Payment interval', { id: 'policy.paymentInterval' }), paymentIntervalLabel(o.paymentInterval))}
          ${row(msg('Period', { id: 'offer.period' }), `${formatDate(o.startDate, lang)} – ${formatDate(o.endDate, lang)}`)}
          ${row(msg('Annual limit', { id: 'offer.annualLimit' }), formatMoney(o.vetCare.annualLimit, o.premium.currency, lang))}
          ${row(msg('Deductible', { id: 'offer.deductible' }), o.deductibleOption, true)}
          ${o.life ? row(msg('Life cover', { id: 'offer.life' }), formatMoney(o.life.sum, o.premium.currency, lang)) : nothing}
          ${o.campaignCode ? row(msg('Campaign code', { id: 'application.campaign' }), o.campaignCode, true) : nothing}
          ${row(msg('Animal', { id: 'policy.animal' }), `${[a.name, a.species, a.breed].filter(Boolean).join(', ')}, ${msg('born', { id: 'application.born' })} ${formatDate(a.birthDate, lang)}`)}
          ${row(msg('Zone', { id: 'offer.zone' }), o.price.facts.zone, true)}
          ${o.hasUnderwriting ? row(msg('Health questions', { id: 'offer.underwriting' }), msg('Answered when the customer takes it out', { id: 'offer.underwritingLater' })) : nothing}
          ${row(msg('Market', { id: 'policy.market' }), o.market)}
        </dl>
      </div>
    </section>`;
  }

  /** The mail the document system sends, and the PDF, opened with an internal link. */
  private mailCard(o: Offer) {
    const lang = getLocale();
    const row = (label: string, value: unknown) => html`<div class="pv-dl__row"><dt>${label}</dt><dd>${value}</dd></div>`;
    const pdf = o.documents?.[0];
    return html`<section class="pv-card" aria-labelledby="mail">
      <div class="pv-card__head"><h2 class="pv-card__title" id="mail">${msg('Mail and PDF', { id: 'offer.mail' })}</h2></div>
      <div class="pv-card__body stack">
        <dl class="pv-dl">
          ${row(
            msg('Mail', { id: 'offer.mailStatus' }),
            this.mail ? html`<a href=${`/notices/${this.mail.id}`} @click=${(e: Event) => (e.preventDefault(), navigate(`/notices/${this.mail!.id}`))}>${noticeStatusLabel(this.mail.status)}</a>` : '–',
          )}
          ${row(msg('Opened by the customer', { id: 'offer.opened' }), this.openedAt ? formatDateTime(this.openedAt, lang) : msg('Not yet', { id: 'offer.notOpened' }))}
          ${row(msg('PDF', { id: 'offer.pdf' }), o.erasure ? msg('Deleted with the personal data', { id: 'offer.pdfDeleted' }) : pdf ? formatDateTime(pdf.createdAt, lang) : msg('Not made', { id: 'offer.noPdf' }))}
        </dl>
        ${pdf && !o.erasure
          ? html`<div><wa-button size="small" appearance="outlined" ?loading=${this.busy === 'open'} @click=${() => this.openPdf(pdf.id)}>${msg('Open the PDF', { id: 'offer.openPdf' })}</wa-button></div>`
          : nothing}
      </div>
    </section>`;
  }

  private actionsCard(o: Offer) {
    return html`<section class="pv-card pv-card--strong" aria-labelledby="actions">
      <div class="pv-card__head"><h2 class="pv-card__title" id="actions">${msg('Take out', { id: 'offer.takeOut' })}</h2></div>
      <div class="pv-card__body stack">
        ${mayTakeOut(this.me, o)
          ? html`<p>${msg('New policy with the offer filled in. The customer and the animal are found or registered there.', { id: 'offer.takeOutDesc' })}</p>
              <div><wa-button variant="brand" @click=${() => navigate(`/policies/new?offer=${encodeURIComponent(o.id)}`)}>${msg('Take out', { id: 'offer.takeOut' })}</wa-button></div>`
          : nothing}
        ${mayMakeOfferPdf(this.me, o)
          ? html`<p>${msg('The offer has no PDF yet, so no mail can be sent.', { id: 'offer.noPdfDesc' })}</p>
              <div><wa-button appearance="outlined" ?loading=${this.busy === 'pdf'} @click=${() => this.makePdf()}>${msg('Make the PDF', { id: 'offer.makePdf' })}</wa-button></div>`
          : nothing}
      </div>
    </section>`;
  }

  /** A customer identified by personal number, never by the email address alone: two people may share one. */
  private linkForm() {
    return html`<section class="pv-card" aria-labelledby="link">
      <div class="pv-card__head"><h2 class="pv-card__title" id="link">${msg('Tie to customer', { id: 'offer.link' })}</h2></div>
      <div class="pv-card__body stack">
        <p>${msg('When the person is identified, e.g. by personal number on the phone. Only that customer may then take the offer out.', { id: 'offer.linkDesc' })}</p>
        <form @submit=${(e: Event) => (e.preventDefault(), void this.findParty())}>
          <wa-input
            label=${msg('Personal number', { id: 'party.personalNumber' })}
            autocomplete="off"
            .value=${this.personalNumber}
            @input=${(e: Event) => (this.personalNumber = (e.target as HTMLInputElement).value)}
          ></wa-input>
          <div><wa-button type="submit" appearance="outlined" ?loading=${this.busy === 'find'}>${msg('Search', { id: 'sales.search' })}</wa-button></div>
        </form>
        ${this.found
          ? this.found.length
            ? html`<div class="choices" role="radiogroup">
                ${this.found.map(
                  (p) => html`<label class="pv-choice">
                    <input type="radio" name="party" .checked=${this.link.partyId === p.id} @change=${() => (this.link = { ...this.link, partyId: p.id })} />
                    <span><span class="pv-choice__title">${displayName(p)}</span><span class="pv-choice__desc pv-mono">${p.id}</span></span>
                  </label>`,
                )}
              </div>`
            : html`<p>${msg('No customer found.', { id: 'offer.noneFound' })}</p>`
          : nothing}
        <form @submit=${this.tie}>
          <wa-textarea
            label=${msg('How the customer was identified', { id: 'offer.linkReason' })}
            rows="2"
            .value=${this.link.reason}
            @input=${(e: Event) => (this.link = { ...this.link, reason: (e.target as HTMLTextAreaElement).value })}
          ></wa-textarea>
          ${this.shown.length && this.busy === '' ? html`<wa-callout variant="danger" role="alert">${this.shown.map((p) => html`<div>${problemLabel(p)}</div>`)}</wa-callout>` : nothing}
          <div><wa-button type="submit" appearance="outlined" ?loading=${this.busy === 'link'}>${msg('Tie to customer', { id: 'offer.link' })}</wa-button></div>
        </form>
      </div>
    </section>`;
  }

  private withdrawForm() {
    return html`<section class="pv-card" aria-labelledby="withdraw">
      <div class="pv-card__head"><h2 class="pv-card__title" id="withdraw">${msg('Withdraw', { id: 'application.withdraw' })}</h2></div>
      <form class="pv-card__body" @submit=${this.withdraw}>
        <p>${msg('The price no longer holds, and the link in the mail stops working.', { id: 'offer.withdrawDesc' })}</p>
        <wa-textarea label=${msg('Reason', { id: 'claim.reason' })} rows="2" .value=${this.withdrawReason} @input=${(e: Event) => (this.withdrawReason = (e.target as HTMLTextAreaElement).value)}></wa-textarea>
        <div><wa-button type="submit" appearance="outlined" ?loading=${this.busy === 'withdraw'}>${msg('Withdraw', { id: 'application.withdraw' })}</wa-button></div>
      </form>
    </section>`;
  }

  /** On request from someone who is not a customer (ADR 0047 §6): cannot be undone. */
  private eraseForm(o: Offer) {
    return html`<section class="pv-card" aria-labelledby="erase">
      <div class="pv-card__head"><h2 class="pv-card__title" id="erase">${msg('Erase personal data', { id: 'offer.erase' })}</h2></div>
      <form class="pv-card__body" @submit=${this.erase}>
        <p>
          ${msg('The name, the email address and the animal\'s name are removed, and the PDF is deleted. It cannot be undone.', { id: 'offer.eraseDesc' })}
          ${o.status === 'open' ? msg('The offer is withdrawn first.', { id: 'offer.eraseOpen' }) : nothing}
        </p>
        <wa-textarea
          label=${msg('How the person asked, and when', { id: 'offer.eraseReason' })}
          rows="2"
          .value=${this.eraseReason}
          @input=${(e: Event) => (this.eraseReason = (e.target as HTMLTextAreaElement).value)}
        ></wa-textarea>
        <div><wa-button type="submit" variant="danger" appearance="outlined" ?loading=${this.busy === 'erase'}>${msg('Erase', { id: 'offer.eraseButton' })}</wa-button></div>
      </form>
    </section>`;
  }

  /** Made, tied, ended and erased: newest first. */
  private historyEntries(o: Offer): LogEntry[] {
    const out: LogEntry[] = [
      { key: 'created', at: o.createdAt, state: 'solid', badge: msg('Made', { id: 'offer.made' }), line: `${o.productVersion}, ${requestedViaLabel(o.requestedVia)}`, status: `offer.created · ${o.createdBy}` },
    ];
    if (o.link) out.push({ key: 'link', at: o.link.linkedAt, state: 'solid', badge: msg('Tied to customer', { id: 'offer.linked' }), line: o.link.reason, status: `${o.link.partyId} · ${o.link.linkedBy}` });
    if (o.end) out.push({ key: 'end', at: o.end.endedAt, state: 'solid', badge: offerStatusLabel(o.end.outcome), line: o.end.reason ?? '', status: `offer.${o.end.outcome} · ${o.end.endedBy}` });
    if (o.erasure) out.push({ key: 'erasure', at: o.erasure.erasedAt, state: 'solid', badge: msg('Erased', { id: 'offer.erased' }), line: `${offerErasureBasisLabel(o.erasure.basis)}: ${o.erasure.reason}`, status: `offer.erased · ${o.erasure.erasedBy}` });
    return out.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  }

  private async openPdf(documentId: string) {
    this.busy = 'open';
    const { data, error } = await this.api.POST('/v1/documents/{documentId}/links', { params: { path: { documentId }, header: { 'Idempotency-Key': crypto.randomUUID() } }, body: { audience: 'internal' } });
    this.busy = '';
    if (data) window.open(data.url, '_blank', 'noopener');
    else this.notice = { variant: 'danger', text: (error as { title?: string } | undefined)?.title ?? msg('Something went wrong.', { id: 'common.error' }) };
  }

  private async findParty() {
    const v = this.personalNumber.trim();
    if (!v) return;
    this.busy = 'find';
    const { data, error } = await this.api.POST('/v1/parties/searches', { body: { type: 'personal-number', country: this.offer!.market, value: v } as never });
    this.busy = '';
    this.found = (data?.items ?? []) as PartyRecord[];
    this.link = { ...this.link, partyId: this.found.length === 1 ? this.found[0]!.id : '' };
    if (error) this.notice = { variant: 'danger', text: (error as { title?: string }).title ?? msg('Something went wrong.', { id: 'common.error' }) };
  }

  private async tie(e: Event) {
    e.preventDefault();
    this.shown = linkProblems(this.link);
    if (this.shown.length) return;
    this.busy = 'link';
    const r = await act(
      () =>
        this.api.POST('/v1/offers/{offerId}/party-links', {
          params: { path: { offerId: this.offerId }, header: { 'Idempotency-Key': this.keys.for('link') } },
          body: { partyId: this.link.partyId, reason: this.link.reason.trim() },
        }),
      () => ({ variant: 'success', text: msg('Tied to the customer.', { id: 'offer.linkedDone' }) }),
    );
    this.finish('link', r);
  }

  private async withdraw(e: Event) {
    e.preventDefault();
    this.shown = this.withdrawReason.trim() ? [] : ['settings.needReason'];
    if (this.shown.length) return (this.notice = { variant: 'danger', text: problemLabel('settings.needReason') });
    this.busy = 'withdraw';
    const r = await act(
      () =>
        this.api.POST('/v1/offers/{offerId}/withdrawals', {
          params: { path: { offerId: this.offerId }, header: { 'Idempotency-Key': this.keys.for('withdraw') } },
          body: { reason: this.withdrawReason.trim() },
        }),
      () => ({ variant: 'success', text: msg('Withdrawn.', { id: 'application.withdrawn' }) }),
    );
    this.finish('withdraw', r);
  }

  private async erase(e: Event) {
    e.preventDefault();
    if (!this.eraseReason.trim()) return (this.notice = { variant: 'danger', text: problemLabel('settings.needReason') });
    this.busy = 'erase';
    const r = await act(
      () =>
        this.api.POST('/v1/offers/{offerId}/erasures', {
          params: { path: { offerId: this.offerId }, header: { 'Idempotency-Key': this.keys.for('erase') } },
          body: { reason: this.eraseReason.trim() },
        }),
      () => ({ variant: 'success', text: msg('The personal data is erased.', { id: 'offer.erasedDone' }) }),
    );
    this.finish('erase', r);
  }

  private async makePdf() {
    this.busy = 'pdf';
    const r = await act(
      () =>
        this.api.POST('/v1/offers/{offerId}/documents', {
          params: { path: { offerId: this.offerId }, header: { 'Idempotency-Key': this.keys.for('pdf') } },
          body: {},
        }),
      () => ({ variant: 'success', text: msg('The PDF is made.', { id: 'offer.pdfMade' }) }),
    );
    this.finish('pdf', r);
  }

  private finish(key: string, r: { ok: boolean; notice: Notice }) {
    this.busy = '';
    this.notice = r.notice;
    if (r.ok) {
      this.keys.done(key);
      this.shown = [];
      void this.load();
    }
  }
}
