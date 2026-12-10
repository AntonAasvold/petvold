/**
 * <pv-mandates>: a party's mandates for Autogiro on its page (ADR 0042, steg
 * 7d): the payer number, the account masked, the status and how it came.
 * With payments:mandates, a mandate on paper is registered and one cancelled.
 * The draws come with step 7e.
 */
import { LitElement, css, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { msg, updateWhenLocaleChanges } from '@lit/localize';
import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/callout/callout.js';
import '@awesome.me/webawesome/dist/components/input/input.js';
import '@awesome.me/webawesome/dist/components/select/select.js';
import '@awesome.me/webawesome/dist/components/option/option.js';
import '@awesome.me/webawesome/dist/components/textarea/textarea.js';
import type { Api } from '../api/client.ts';
import type { components } from '../api/schema';
import { act, type Notice } from '../actions.ts';
import { IdempotencyKeys } from '../decide.ts';
import { formatDate, formatDateTime } from '../format.ts';
import { getLocale } from '../i18n.ts';
import {
  MANDATE_CANCEL_REASONS,
  cancelMandateBody,
  cancelMandateProblems,
  emptyMandate,
  mandateBody,
  mandateProblems,
  payerNumberText,
  type MandateCancelForm,
  type MandateCancelReason,
  type MandateForm,
  type MandateProblem,
} from '../mandate-logic.ts';
import type { Me } from '../permissions.ts';
import { pvComponents } from '../styles/pv-components.ts';
import './data-grid.ts';
import type { Column } from './data-grid.ts';
import './pv-date.ts';

type Mandate = components['schemas']['Mandate'];
type PayerAccount = { id: string; market: string; currency: string };

const value = (e: Event) => (e.target as HTMLInputElement).value;
const today = () => new Date().toISOString().slice(0, 10);
const nowLocal = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

@customElement('pv-mandates')
export class Mandates extends LitElement {
  @property({ attribute: false }) api!: Api;
  @property({ attribute: false }) me: Me | null = null;
  @property({ attribute: 'party-id' }) partyId = '';
  @state() private items: Mandate[] = [];
  @state() private accounts: PayerAccount[] = [];
  @state() private loading = true;
  @state() private error = '';
  @state() private open = false;
  @state() private form: MandateForm = emptyMandate(nowLocal());
  @state() private shown: MandateProblem[] = [];
  @state() private cancelling: Mandate | null = null;
  @state() private cancel: MandateCancelForm = { reason: '', effectiveDate: '', note: '' };
  @state() private cancelShown: ('reason' | 'note' | 'date')[] = [];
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
        display: block;
      }
      form {
        display: flex;
        flex-direction: column;
        gap: var(--space-3);
        margin-top: var(--space-3);
      }
      .pair {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-3);
      }
      .pair > * {
        flex: 1 1 12rem;
        min-width: 0;
      }
      .pv-card__body p {
        margin: 0;
      }
      /* The id in code type, its label and hint as text. */
      wa-input.mono::part(input) {
        font-family: var(--font-mono);
      }
    `,
  ];

  protected updated(changed: Map<string, unknown>): void {
    if (changed.has('partyId') && this.partyId) void this.load();
  }

  private async load() {
    this.loading = true;
    const { data, error } = await this.api.GET('/v1/mandates', { params: { query: { partyId: this.partyId } } });
    // Newest first.
    this.items = [...(data?.items ?? [])].reverse();
    this.error = data ? '' : ((error as { title?: string } | undefined)?.title ?? msg('Something went wrong.', { id: 'common.error' }));
    const accounts = await this.api.GET('/v1/payer-accounts', { params: { query: { partyId: this.partyId, market: 'SE' } } }).catch(() => ({ data: undefined }));
    this.accounts = ((accounts.data as { items?: PayerAccount[] } | undefined)?.items ?? []).filter((a) => a.market === 'SE');
    if (!this.form.payerAccountId && this.accounts.length === 1) this.form = { ...this.form, payerAccountId: this.accounts[0]!.id };
    this.loading = false;
  }

  private statusText(m: Mandate): string {
    switch (m.status) {
      case 'pending':
        return msg('Waits for Bankgirot', { id: 'mandate.pending' });
      case 'active':
        return msg('Active', { id: 'mandate.active' });
      case 'rejected':
        return msg('Rejected', { id: 'mandate.rejected' });
      case 'cancelled':
        return msg('Cancelled', { id: 'mandate.cancelled' });
    }
  }

  private sourceText(s: Mandate['source']): string {
    return s === 'paper' ? msg('Paper', { id: 'mandate.paper' }) : s === 'internetbank' ? msg('Internet bank', { id: 'mandate.internetbank' }) : msg("The insurer's channel", { id: 'mandate.channel' });
  }

  private reasonText(r: MandateCancelReason): string {
    switch (r) {
      case 'payer-request':
        return msg('The customer asks for it', { id: 'mandate.reasonPayer' });
      case 'insufficient-funds-repeated':
        return msg('Insufficient funds several times', { id: 'mandate.reasonFunds' });
      case 'account-closed':
        return msg('The account is closed', { id: 'mandate.reasonClosed' });
      case 'insurer-other':
        return msg('The insurer, for another reason (30 days)', { id: 'mandate.reasonInsurer' });
    }
  }

  private columns(): Column<Mandate>[] {
    const lang = getLocale();
    const writable = !!this.me?.permissions.includes('payments:mandates');
    return [
      { key: 'payerNumber', header: msg('Payer number', { id: 'mandate.payerNumber' }), value: (m) => html`<span class="pv-mono">${payerNumberText(m.payerNumber)}</span>` },
      { key: 'account', header: msg('Account', { id: 'payee.account' }), value: (m) => html`<span class="pv-mono">${`${m.account.clearing} ${m.account.account}`.trim() || '–'}</span>` },
      {
        key: 'status',
        header: msg('Status', { id: 'claims.col.status' }),
        value: (m) =>
          html`<span class="pv-badge ${m.status === 'active' ? 'pv-badge--solid' : m.status === 'pending' ? 'pv-badge--pending' : ''}">${this.statusText(m)}</span>${m.cancellation && m.status !== 'cancelled'
              ? html` <span>${msg('Cancelled from', { id: 'mandate.cancelledFrom' })} ${formatDate(m.cancellation.effectiveDate, lang)}</span>`
              : nothing}`,
      },
      { key: 'signed', header: msg('Signed', { id: 'mandate.signed' }), value: (m) => `${formatDateTime(m.signedAt, lang)} · ${this.sourceText(m.source)}` },
      {
        key: 'actions',
        header: '',
        value: (m) =>
          writable && !m.cancellation && m.status !== 'rejected' && m.status !== 'cancelled'
            ? html`<wa-button size="small" appearance="outlined" @click=${() => ((this.cancelling = m), (this.cancel = { reason: '', effectiveDate: '', note: '' }), (this.cancelShown = []), (this.notice = null))}
                >${msg('Cancel', { id: 'mandate.cancel' })}</wa-button
              >`
            : '',
      },
    ];
  }

  private problemText(p: MandateProblem): string {
    switch (p) {
      case 'payerAccount':
        return msg('Choose the payer account the mandate pays for.', { id: 'mandate.needAccount' });
      case 'clearing':
        return msg('The clearing number has 4 or 5 digits.', { id: 'payee.clearingProblem' });
      case 'account':
        return msg('The account number has 6 to 12 digits.', { id: 'payee.accountProblem' });
      case 'signedAt':
        return msg('Give when the customer signed it, not in the future.', { id: 'mandate.needSigned' });
      case 'document':
        return msg('A document id begins with doc_.', { id: 'mandate.badDocument' });
    }
  }

  private async submit(e: Event) {
    e.preventDefault();
    this.shown = mandateProblems(this.form, nowLocal());
    if (this.shown.length) return;
    this.busy = true;
    const key = `mandate:${this.partyId}`;
    const body = mandateBody(this.form, this.partyId);
    const { ok, notice } = await act(
      () => this.api.POST('/v1/mandates', { params: { header: { 'Idempotency-Key': this.keys.for(key) } }, body }),
      () => ({ variant: 'success', text: msg('Registered. The mandate waits for Bankgirot.', { id: 'mandate.saved' }) }),
    );
    this.busy = false;
    this.notice = notice;
    if (ok) {
      this.keys.done(key);
      this.open = false;
      this.form = emptyMandate(nowLocal());
      await this.load();
    }
  }

  private async doCancel(e: Event) {
    e.preventDefault();
    const m = this.cancelling;
    if (!m) return;
    this.cancelShown = cancelMandateProblems(this.cancel, today());
    if (this.cancelShown.length) return;
    this.busy = true;
    const key = `mandate-cancel:${m.id}`;
    const { ok, notice } = await act(
      () => this.api.POST('/v1/mandates/{mandateId}/cancellations', { params: { path: { mandateId: m.id }, header: { 'Idempotency-Key': this.keys.for(key) } }, body: cancelMandateBody(this.cancel) }),
      () => ({ variant: 'success', text: msg('Cancelled. It goes to Bankgirot in the next file.', { id: 'mandate.cancelSaved' }) }),
    );
    this.busy = false;
    this.notice = notice;
    if (ok) {
      this.keys.done(key);
      this.cancelling = null;
      await this.load();
    }
  }

  private formView() {
    const f = this.form;
    const set = (patch: Partial<MandateForm>) => (this.form = { ...f, ...patch });
    return html`<form @submit=${(e: Event) => this.submit(e)} novalidate>
      <wa-select label=${msg('Payer account', { id: 'mandate.payerAccount' })} value=${f.payerAccountId} @change=${(e: Event) => set({ payerAccountId: value(e) })}>
        ${this.accounts.map((a) => html`<wa-option value=${a.id}>${a.id} · ${a.currency}</wa-option>`)}
      </wa-select>
      ${this.accounts.length ? nothing : html`<p>${msg('The party has no payer account in SE yet: it gets one with its first premium plan.', { id: 'mandate.noAccount' })}</p>`}
      <div class="pair">
        <wa-input label=${msg('Clearing number', { id: 'payee.clearing' })} inputmode="numeric" .value=${f.clearing} @input=${(e: Event) => set({ clearing: value(e) })}></wa-input>
        <wa-input label=${msg('Account number', { id: 'payee.accountNo' })} inputmode="numeric" .value=${f.account} @input=${(e: Event) => set({ account: value(e) })}></wa-input>
      </div>
      <div class="pair">
        <wa-select label=${msg('How it came', { id: 'mandate.source' })} value=${f.source} @change=${(e: Event) => set({ source: value(e) as MandateForm['source'] })}>
          <wa-option value="paper">${this.sourceText('paper')}</wa-option>
          <wa-option value="channel">${this.sourceText('channel')}</wa-option>
        </wa-select>
        <wa-input type="datetime-local" label=${msg('Signed', { id: 'mandate.signed' })} .value=${f.signedAt} @input=${(e: Event) => set({ signedAt: value(e) })}></wa-input>
      </div>
      <wa-input
        class="mono"
        label=${msg('The signed mandate in the archive (optional)', { id: 'mandate.document' })}
        hint=${msg('Upload it to the party’s documents first, and give its id here.', { id: 'mandate.documentHint' })}
        .value=${f.documentId}
        @input=${(e: Event) => set({ documentId: value(e) })}
      ></wa-input>
      ${this.shown.length ? html`<wa-callout variant="danger" role="alert">${this.shown.map((p) => html`<div>${this.problemText(p)}</div>`)}</wa-callout>` : nothing}
      <wa-button type="submit" variant="brand" ?loading=${this.busy}>${msg('Register the mandate', { id: 'mandate.register' })}</wa-button>
    </form>`;
  }

  private cancelView(m: Mandate) {
    const f = this.cancel;
    const set = (patch: Partial<MandateCancelForm>) => (this.cancel = { ...f, ...patch });
    const problems: Record<'reason' | 'note' | 'date', string> = {
      reason: msg('Choose a reason.', { id: 'mandate.needReason' }),
      note: msg('The insurer gives a note with its reason.', { id: 'mandate.needNote' }),
      date: msg('The insurer cancels with 30 days’ notice.', { id: 'mandate.needNotice' }),
    };
    return html`<form @submit=${(e: Event) => this.doCancel(e)} novalidate aria-label=${`${msg('Cancel', { id: 'mandate.cancel' })} ${payerNumberText(m.payerNumber)}`}>
      <wa-select label=${msg('Reason', { id: 'claim.reason' })} value=${f.reason} @change=${(e: Event) => set({ reason: value(e) as MandateCancelReason })}>
        ${MANDATE_CANCEL_REASONS.map((r) => html`<wa-option value=${r}>${this.reasonText(r)}</wa-option>`)}
      </wa-select>
      ${f.reason === 'insurer-other'
        ? html`<pv-date label=${msg('From (empty: in 30 days)', { id: 'mandate.from' })} .value=${f.effectiveDate} @change=${(e: Event) => set({ effectiveDate: value(e) })}></pv-date>`
        : nothing}
      <wa-textarea label=${msg('Note', { id: 'mandate.note' })} rows="2" .value=${f.note} @input=${(e: Event) => set({ note: value(e) })}></wa-textarea>
      ${this.cancelShown.length ? html`<wa-callout variant="danger" role="alert">${this.cancelShown.map((p) => html`<div>${problems[p]}</div>`)}</wa-callout>` : nothing}
      <div class="pair">
        <wa-button type="submit" variant="brand" ?loading=${this.busy}>${msg('Cancel the mandate', { id: 'mandate.cancelDo' })}</wa-button>
        <wa-button appearance="outlined" @click=${() => (this.cancelling = null)}>${msg('Back', { id: 'mandate.back' })}</wa-button>
      </div>
    </form>`;
  }

  render() {
    const writable = !!this.me?.permissions.includes('payments:mandates');
    return html`<section class="pv-card" aria-labelledby="mandates">
      <div class="pv-card__head">
        <h2 class="pv-card__title" id="mandates">${msg('Autogiro mandates', { id: 'mandate.title' })}</h2>
        ${writable && !this.open
          ? html`<wa-button size="small" appearance="outlined" @click=${() => ((this.open = true), (this.notice = null))}>${msg('Register a mandate', { id: 'mandate.new' })}</wa-button>`
          : nothing}
      </div>
      <div class="pv-card__body">
        ${this.notice ? html`<wa-callout variant=${this.notice.variant} role=${this.notice.variant === 'success' ? 'status' : 'alert'}>${this.notice.text}</wa-callout>` : nothing}
        <pv-data-grid
          .columns=${this.columns()}
          .rows=${this.items}
          label=${msg('Autogiro mandates', { id: 'mandate.title' })}
          ?loading=${this.loading}
          error=${this.error}
          empty-text=${msg('No mandates. The premium is paid by invoice.', { id: 'mandate.none' })}
        ></pv-data-grid>
        ${this.cancelling ? this.cancelView(this.cancelling) : nothing} ${this.open ? this.formView() : nothing}
      </div>
    </section>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'pv-mandates': Mandates;
  }
}
