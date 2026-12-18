/**
 * <pv-policy-issue>: New policy, the guided way for customer service (ADR 0029,
 * 0030, 0031). Price first, from what the customer says about the animal, to
 * compare the products on sale; then the customer and the animal, found or
 * registered; the health questions when the product has underwriting rules;
 * the information and acceptance; payment; and a summary to read aloud before
 * the policy is issued or the application sent. From an animal's or a
 * customer's page those are filled in. See docs/processer/teckning.md.
 */
import { LitElement, css, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { msg, updateWhenLocaleChanges } from '@lit/localize';
import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/callout/callout.js';
import '@awesome.me/webawesome/dist/components/input/input.js';
import '@awesome.me/webawesome/dist/components/select/select.js';
import '@awesome.me/webawesome/dist/components/option/option.js';
import '@awesome.me/webawesome/dist/components/checkbox/checkbox.js';
import '../components/pv-date.ts';
import type { Api } from '../api/client.ts';
import type { components } from '../api/schema';
import { act, type Notice } from '../actions.ts';
import { animalFields } from '../components/animal-fields.ts';
import { partyFields } from '../components/party-fields.ts';
import { IdempotencyKeys } from '../decide.ts';
import { formatDate, formatMoney } from '../format.ts';
import { getLocale } from '../i18n.ts';
import { animalProblems, emptyAnimal, registerAnimalBody, type AnimalForm } from '../animal-logic.ts';
import { displayName, emptyParty, partyProblems, partyStatus, registerBody, type IdentifierForm, type PartyForm } from '../party-logic.ts';
import {
  CHANNELS,
  answerProblems,
  answersBody,
  answersFor,
  applicationBody,
  emptyIssue,
  insuredFrom,
  issueBody,
  latestStart,
  lifeOpen,
  lifePremiumOf,
  needsApplication,
  paymentIntervalsOf,
  withProductDefaults,
  type AnswerForm,
  type IssueForm,
  type ProductLike,
} from '../policy-form.ts';
import { labelOf, loadReferences, type References } from '../reference.ts';
import { navigate } from '../router.ts';
import {
  REQUESTED_VIA,
  badFacts,
  emptyOfferForm,
  factsToAsk,
  fieldsOf,
  givenFacts,
  emptyProspect,
  firstOpen,
  fromOffer,
  offerBody,
  offerDifferences,
  offerFormProblems,
  priceChanged,
  prospectProblems,
  salesQuoteBody,
  animalStepStart,
  stepAfter,
  stepBefore,
  stepProblems,
  stepsFor,
  type FactValue,
  type OfferForm,
  type OfferToTake,
  type PriceFactLike,
  type Prospect,
  type SalesState,
  type Step,
} from '../sales-logic.ts';
import type { Me } from '../permissions.ts';
import { pvComponents } from '../styles/pv-components.ts';
import { channelLabelFor, documentLabel, offerDifferenceLabel, paymentIntervalLabel, problemLabel, requestedViaLabel, underwritingLabel } from './labels.ts';

type Product = components['schemas']['ProductVersion'];
type Quote = components['schemas']['Quote'];
type Question = components['schemas']['ApplicationQuestions']['questions'][number];
type PartyRecord = components['schemas']['PartyRecord'];
type Application = components['schemas']['Application'];
type Offer = components['schemas']['Offer'];
type AnimalPolicy = { id: string; versions: { validFrom: string; validTo: string; status: string; sysTo?: string }[] };

const today = () => new Date().toISOString().slice(0, 10);
/** Now as datetime-local wants it, in the browser's time zone. */
const nowLocal = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

/** A product on sale, with its price at the product's defaults for comparing. */
interface Compared {
  product: Product;
  quote?: Quote;
  problem?: string;
}

@customElement('pv-policy-issue')
export class PolicyIssue extends LitElement {
  @property({ attribute: false }) api!: Api;
  @property({ attribute: false }) me: Me | null = null;
  @state() private step: Step = 'price';
  @state() private form: IssueForm = emptyIssue(today(), nowLocal());
  @state() private prospect: Prospect = emptyProspect();
  @state() private refs: References | null = null;
  @state() private products: Product[] = [];
  /** The products compared, or null before the prices are shown. */
  @state() private compared: Compared[] | null = null;
  @state() private quote: Quote | null = null;
  /** The facts the chosen product's tariff and price terms read on the start date (ADR 0045), and for which. */
  @state() private read: { for: string; facts: PriceFactLike[] } = { for: '', facts: [] };
  /** The yearly premium the customer heard in the first step. */
  @state() private indication: number | null = null;

  @state() private holder: PartyRecord | null = null;
  @state() private search: { type: 'personal-number' | 'text'; value: string } = { type: 'personal-number', value: '' };
  @state() private found: PartyRecord[] | null = null;
  @state() private newParty: { form: PartyForm; identifier: IdentifierForm } | null = null;

  @state() private animal: { id: string; name: string; species: string; breed?: string; birthDate: string; sex?: string; neutered?: boolean; fields?: Record<string, FactValue> } | null = null;
  @state() private holderAnimals: { id: string; name: string; species: string; birthDate: string }[] = [];
  @state() private animalPolicies: AnimalPolicy[] = [];
  @state() private newAnimal: AnimalForm | null = null;

  @state() private questions: Question[] = [];
  @state() private answers: AnswerForm[] = [];
  @state() private application: Application | null = null;
  @state() private policyId = '';

  /** Send as offer (ADR 0047): the recipient's details while they are given, and the offer once sent. */
  @state() private offering: OfferForm | null = null;
  @state() private sent: { offer: Offer; pdfProblem?: string } | null = null;
  /** The offer being taken out (?offer=), to fill in and compare with. */
  @state() private taking: OfferToTake | null = null;

  @state() private shown: string[] = [];
  @state() private notice: Notice | null = null;
  @state() private busy = '';
  private keys = new IdempotencyKeys();
  /** The steps settled when the page opened (the customer and the animal from their pages, the customer from an offer): passed over. */
  private given = new Set<Step>();
  /** The number of the latest price request. */
  private quoting = 0;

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
      h1 {
        margin: var(--space-2) 0 var(--space-6);
        font: 700 36px/1.1 var(--font-display);
        letter-spacing: -0.02em;
      }
      .steps {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-2);
        margin: 0 0 var(--space-6);
        padding: 0;
        list-style: none;
      }
      .steps button {
        display: inline-flex;
        align-items: center;
        gap: var(--space-2);
        min-height: var(--size-control);
        padding: 0 var(--space-3);
        border: var(--border-hairline) dashed var(--line-control);
        border-radius: var(--radius-md);
        background: var(--paper);
        color: var(--text-secondary);
        font: 500 14px/1 var(--font-sans);
      }
      .steps button.done {
        border-style: solid;
        color: var(--ink);
        cursor: pointer;
      }
      .steps button[aria-current='step'] {
        border-style: solid;
        background: var(--ink);
        color: var(--paper);
        font-weight: 600;
      }
      .steps button:disabled {
        cursor: default;
      }
      .steps .no {
        font-family: var(--font-mono);
        font-size: 12px;
      }
      .cols {
        display: flex;
        flex-wrap: wrap;
        align-items: flex-start;
        gap: var(--space-6);
      }
      .main {
        flex: 999 1 520px;
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: var(--space-6);
      }
      .side {
        flex: 1 1 300px;
        max-width: 380px;
        min-width: 0;
        position: sticky;
        top: var(--space-6);
      }
      .row {
        display: flex;
        flex-wrap: wrap;
        align-items: flex-start;
        gap: var(--space-4);
      }
      .row > * {
        flex: 1 1 200px;
      }
      .row > .pv-choice {
        flex: 0 1 160px;
      }
      .choices {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
        gap: var(--space-3);
      }
      .pv-choice__desc {
        display: block;
        font-size: 13px;
        color: var(--text-secondary);
      }
      .price {
        display: block;
        margin: var(--space-1) 0;
        font: 600 18px/1.2 var(--font-sans);
      }
      .choices .pv-mono {
        overflow-wrap: anywhere;
      }
      .actions {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-3);
      }
      button.pv-choice {
        width: 100%;
        color: var(--ink);
        font: inherit;
        text-align: left;
      }
      fieldset {
        display: flex;
        flex-direction: column;
        gap: var(--space-2);
        margin: 0;
        padding: 0;
        border: 0;
      }
      legend {
        padding: 0 0 var(--space-2);
        font-weight: 600;
      }
      .pv-card__body p {
        margin: 0;
      }
      .nav {
        display: flex;
        gap: var(--space-3);
        justify-content: space-between;
      }
      .nav-end {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-3);
      }
      .read {
        font-size: 16px;
        line-height: 1.6;
      }
      wa-button.wide {
        width: 100%;
      }
      @media (max-width: 900px) {
        .side {
          position: static;
          max-width: none;
        }
      }
    `,
  ];

  connectedCallback(): void {
    super.connectedCallback();
    void loadReferences(this.api).then((r) => (this.refs = r), () => undefined);
    const q = new URLSearchParams(location.search);
    const animalId = q.get('animal') ?? '';
    const holder = q.get('holder') ?? '';
    const offerId = q.get('offer') ?? '';
    void (async () => {
      if (/^ofr_/.test(offerId)) return this.takeOffer(offerId);
      if (/^pty_/.test(holder)) await this.chooseHolder(holder);
      if (this.holder) this.given.add('customer');
      if (/^ani_/.test(animalId)) await this.chooseAnimal(animalId);
      if (this.animal) this.given.add('animal');
      if (this.animal) await this.compare();
    })();
  }

  /** Fills in New policy from an open offer: its product, choices and animal; and its customer, if it has one. */
  private async takeOffer(offerId: string) {
    const { data, error } = await this.api.GET('/v1/offers/{offerId}', { params: { path: { offerId } } });
    if (!data) {
      this.notice = { variant: 'danger', text: (error as { title?: string } | undefined)?.title ?? msg('Something went wrong.', { id: 'common.error' }) };
      return;
    }
    if (data.status !== 'open' || data.erasure) {
      this.notice = { variant: 'warning', text: msg('The offer is no longer open, so its price does not hold.', { id: 'sales.offerClosed' }) };
      return;
    }
    const o = data as unknown as OfferToTake;
    const filled = fromOffer(o, this.form);
    this.taking = o;
    this.form = filled.form;
    this.prospect = filled.prospect;
    if (o.partyId) await this.chooseHolder(o.partyId);
    if (this.holder) this.given.add('customer');
    await this.compare();
  }

  private product(): ProductLike | null {
    return (this.products.find((p) => p.id === this.form.productVersion) as unknown as ProductLike | undefined) ?? null;
  }

  private state(): SalesState {
    const insured = this.animal ? !!insuredFrom(this.animalPolicies, this.form.startDate) : false;
    return {
      form: this.form,
      prospect: this.prospect,
      product: this.product(),
      answers: this.answers,
      ...(this.animal ? { birthDate: this.animal.birthDate, animalSpecies: this.animal.species } : {}),
      holderBlocked: !!this.holder && partyStatus(this.holder, today()) !== 'active',
      insured,
      badFacts: badFacts(this.asked(), this.form.facts),
    };
  }

  /** The facts the seller is asked for, for the chosen product. */
  private asked(): PriceFactLike[] {
    return factsToAsk(this.read.facts, { animal: !!this.form.animalId, holder: !!this.form.policyholderPartyId });
  }

  /** The facts given for the price, as the API takes them. */
  private factsGiven(o: { interval?: boolean } = {}): Record<string, FactValue> {
    return givenFacts(this.form, this.asked(), this.read.facts.map((f) => f.key), o);
  }

  /** What the chosen product reads on the start date; loaded again when either changes. */
  private async loadRead(p: { id: string }) {
    const key = `${p.id}|${this.form.startDate}`;
    if (this.read.for === key) return;
    const { data } = await this.api.GET('/v1/price-facts', { params: { query: { productVersion: p.id, startDate: this.form.startDate } } });
    this.read = { for: key, facts: (data?.items ?? []) as PriceFactLike[] };
  }

  private steps(): Step[] {
    return stepsFor(this.product());
  }

  private set(patch: Partial<IssueForm>, requote = true) {
    this.form = { ...this.form, ...patch };
    this.keys.done('issue');
    if (requote) void this.requote();
  }

  // ---- loading ----

  /** Products on sale on the start date for the species, each priced at its defaults. */
  private async compare() {
    const species = this.animal?.species ?? this.prospect.species;
    if (!this.animal && prospectProblems(this.prospect, this.form.startDate, today()).length) {
      this.shown = prospectProblems(this.prospect, this.form.startDate, today());
      return;
    }
    this.shown = [];
    this.busy = 'compare';
    const { data } = await this.api.GET('/v1/product-versions', { params: { query: { onSale: this.form.startDate, market: this.form.market, ...(species ? { species } : {}) } } });
    this.products = data?.items ?? [];
    this.compared = await Promise.all(
      this.products.map(async (product): Promise<Compared> => {
        const p = product as unknown as ProductLike;
        if (!p.content.tariffSeries) return { product };
        const { data: quote, error } = await this.api.POST('/v1/quotes', { body: salesQuoteBody(withProductDefaults(this.form, p), p, this.prospect, [], this.factsGiven()) as never });
        return quote ? { product, quote } : { product, problem: (error as { title?: string } | undefined)?.title ?? msg('Something went wrong.', { id: 'common.error' }) };
      }),
    );
    this.busy = '';
    if (this.form.productVersion && !this.product()) this.form = { ...this.form, productVersion: '' };
    if (this.product()) await this.requote();
  }

  private async choose(product: Product) {
    this.form = withProductDefaults(this.form, product as unknown as ProductLike);
    this.questions = [];
    this.answers = [];
    await this.requote();
  }

  /** The price for the choices now: for the prospect, or for the chosen animal and customer. */
  private async requote() {
    const p = this.product();
    this.quote = null;
    if (!p || !p.content.tariffSeries) return;
    if (!this.form.animalId && prospectProblems(this.prospect, this.form.startDate, today()).length) return;
    await this.loadRead(p);
    // The answers go with the quote once all are given; a part of them is refused.
    const answered = needsApplication(p) && this.answers.length && !answerProblems(this.answers).length ? answersBody(this.answers) : [];
    const asked = ++this.quoting;
    const { data, error } = await this.api.POST('/v1/quotes', { body: salesQuoteBody(this.form, p, this.prospect, answered, this.factsGiven()) as never });
    // Only the latest request counts: an earlier answer may come back later.
    if (asked !== this.quoting) return;
    if (data) {
      this.quote = data;
      this.notice = null;
    } else this.notice = { variant: 'danger', text: (error as { detail?: string; title?: string } | undefined)?.detail ?? (error as { title?: string } | undefined)?.title ?? msg('Something went wrong.', { id: 'common.error' }) };
  }

  private async chooseHolder(partyId: string) {
    const { data } = await this.api.GET('/v1/parties/{partyId}', { params: { path: { partyId } } });
    if (!data) return;
    this.holder = data as PartyRecord;
    this.found = null;
    this.newParty = null;
    this.form = { ...this.form, policyholderPartyId: data.id, market: data.market };
    const animals = await this.api.GET('/v1/animals', { params: { query: { ownerPartyId: data.id } } }).then((r) => r.data?.items ?? [], () => []);
    this.holderAnimals = animals.filter((a) => !a.deceasedOn).map((a) => ({ id: a.id, name: a.name, species: a.species, birthDate: a.birthDate }));
    void this.requote();
  }

  private async chooseAnimal(animalId: string) {
    const { data } = await this.api.GET('/v1/animals/{animalId}', { params: { path: { animalId } } });
    if (!data) return;
    this.animal = {
      id: data.id,
      name: data.name,
      species: data.species,
      ...(data.breed ? { breed: data.breed } : {}),
      birthDate: data.birthDate,
      ...(data.sex ? { sex: data.sex } : {}),
      neutered: data.neutered,
      ...(data.fields ? { fields: data.fields } : {}),
    };
    this.newAnimal = null;
    this.prospect = { ...this.prospect, species: data.species, breed: data.breed ?? '', birthDate: data.birthDate };
    this.form = { ...this.form, animalId: data.id, market: data.market };
    this.animalPolicies = await this.api.GET('/v1/policies', { params: { query: { animalId: data.id } } }).then((r) => (r.data?.items ?? []) as AnimalPolicy[], () => []);
    void this.requote();
  }

  private async loadQuestions() {
    const p = this.product();
    const species = this.animal?.species ?? this.prospect.species;
    if (!p || !needsApplication(p) || !species) return;
    if (this.questions.length) return;
    const { data } = await this.api.GET('/v1/application-questions', { params: { query: { productVersion: p.id, species, date: this.form.startDate } } });
    this.questions = data?.questions ?? [];
    this.answers = answersFor(this.questions);
  }

  // ---- moving between steps ----

  private go(to: Step) {
    const steps = this.steps();
    const forward = steps.indexOf(to) > steps.indexOf(this.step);
    if (forward) {
      const open = firstOpen(steps, to, this.state(), today(), nowLocal());
      if (open) {
        this.step = open;
        this.shown = stepProblems(open, this.state(), today(), nowLocal());
        return;
      }
    }
    if (this.step === 'price') this.indication = this.quote?.price.annualPremium ?? null;
    this.shown = [];
    this.notice = null;
    this.step = to;
    if (to === 'health') void this.loadQuestions();
    if (to === 'animal') void this.startAnimalStep();
    if (to === 'acceptance' && this.form.acceptedAt < nowLocal().slice(0, 13)) this.form = { ...this.form, acceptedAt: nowLocal() };
    if (to === 'summary') void this.requote();
    this.renderRoot.querySelector('h1')?.scrollIntoView({ block: 'start' });
  }

  private next() {
    const following = stepAfter(this.steps(), this.step, this.given, this.state(), today(), nowLocal());
    if (following) this.go(following);
  }

  private back() {
    const before = stepBefore(this.steps(), this.step, this.given, this.state(), today(), nowLocal());
    if (before) this.go(before);
  }

  /** The animal step without an animal: the customer's one that fits the price step, or the register form when they have none of the species. */
  private async startAnimalStep() {
    if (this.form.animalId || this.newAnimal) return;
    const start = animalStepStart(this.holderAnimals, this.prospect);
    if (start === 'register') this.startAnimal();
    else if (start !== 'choice') await this.chooseAnimal(start.choose);
  }

  // ---- rendering ----

  render() {
    const steps = this.steps();
    const at = steps.indexOf(this.step);
    return html`
      <nav class="crumbs" aria-label=${msg('Breadcrumb', { id: 'common.breadcrumb' })}>
        <a href="/policies" @click=${(e: Event) => (e.preventDefault(), navigate('/policies'))}>${msg('Policies', { id: 'nav.policies' })}</a>
        <span aria-hidden="true">/</span><span aria-current="page">${msg('New policy', { id: 'sales.title' })}</span>
      </nav>
      <h1>${msg('New policy', { id: 'sales.title' })}</h1>
      <ol class="steps" aria-label=${msg('Steps', { id: 'sales.steps' })}>
        ${steps.map(
          (s, i) => html`<li>
            <button
              type="button"
              class=${i < at ? 'done' : ''}
              aria-current=${i === at ? 'step' : nothing}
              ?disabled=${i >= at || this.step === 'result'}
              @click=${() => this.go(s)}
            >
              <span class="no">${i + 1}</span>${this.stepLabel(s)}
            </button>
          </li>`,
        )}
      </ol>
      <div class="cols">
        <div class="main">
          ${this.sent ? this.offerSentStep() : this.offering ? this.offerStep() : this.body()}
          ${this.shown.length ? html`<wa-callout variant="danger" role="alert">${this.shown.map((x) => html`<div>${problemLabel(x)}</div>`)}</wa-callout>` : nothing}
          ${this.notice ? html`<wa-callout variant=${this.notice.variant} role="alert">${this.notice.text}</wa-callout>` : nothing}
          ${this.step === 'result' || this.sent ? nothing : this.offering ? this.offerNavigation() : this.navigation()}
        </div>
        ${this.step === 'result' || this.sent ? nothing : html`<div class="side">${this.priceCard()}</div>`}
      </div>
    `;
  }

  private stepLabel(s: Step) {
    switch (s) {
      case 'price':
        return msg('Price', { id: 'policy.price' });
      case 'customer':
        return msg('Customer', { id: 'sales.customer' });
      case 'animal':
        return msg('Animal', { id: 'sales.animal' });
      case 'health':
        return msg('Health questions', { id: 'policy.health' });
      case 'acceptance':
        return msg('Information and acceptance', { id: 'sales.acceptance' });
      case 'payment':
        return msg('Payment', { id: 'sales.payment' });
      case 'summary':
        return msg('Summary', { id: 'sales.summary' });
      case 'result':
        return msg('Result', { id: 'sales.result' });
    }
  }

  private body() {
    switch (this.step) {
      case 'price':
        return this.priceStep();
      case 'customer':
        return this.customerStep();
      case 'animal':
        return this.animalStep();
      case 'health':
        return this.healthStep();
      case 'acceptance':
        return this.acceptanceStep();
      case 'payment':
        return this.paymentStep();
      case 'summary':
        return this.summaryStep();
      case 'result':
        return this.resultStep();
    }
  }

  private navigation() {
    const summary = this.step === 'summary';
    const p = this.product();
    return html`<div class="nav">
      ${this.step === 'price' ? html`<span></span>` : html`<wa-button appearance="outlined" @click=${() => this.back()}>${msg('Back', { id: 'sales.back' })}</wa-button>`}
      ${summary
        ? html`<wa-button variant="brand" ?loading=${this.busy === 'issue'} @click=${() => this.submit()}
            >${needsApplication(p) ? msg('Send the application', { id: 'policy.submitApplication' }) : msg('Issue the policy', { id: 'policy.submitIssue' })}</wa-button
          >`
        : html`<span class="nav-end">
            ${this.mayOffer() ? html`<wa-button appearance="outlined" @click=${() => this.startOffer()}>${msg('Send as offer', { id: 'sales.sendOffer' })}</wa-button>` : nothing}
            <wa-button variant="brand" @click=${() => this.next()}>${msg('Continue', { id: 'sales.continue' })}</wa-button>
          </span>`}
    </div>`;
  }

  /** After the price: a product with a tariff, priced, and not taken from an offer already. */
  private mayOffer(): boolean {
    const p = this.product();
    return this.step === 'price' && !this.taking && !!p?.content.tariffSeries && !!this.quote && !!this.me?.permissions.includes('offers:write');
  }

  private startOffer() {
    this.shown = stepProblems('price', this.state(), today(), nowLocal());
    if (this.shown.length) return;
    this.notice = null;
    this.offering = { ...emptyOfferForm(), requestedVia: 'phone' };
  }

  private money(m: number) {
    return formatMoney(m, this.product()?.content.currency ?? 'SEK', getLocale());
  }

  // Step 1: the price, before anything is registered.
  private priceStep() {
    const x = this.prospect;
    const value = (e: Event) => (e.target as HTMLInputElement).value;
    const setProspect = (patch: Partial<Prospect>) => {
      this.prospect = { ...this.prospect, ...patch };
      this.compared = null;
      // An animal registered later gets these facts: a new request, not a repeat of an earlier one.
      this.keys.done('animal');
    };
    const breeds = (this.refs?.breeds ?? []).filter((b) => b.parent === x.species);
    return html`
      <section class="pv-card" aria-labelledby="about">
        <div class="pv-card__head"><h2 class="pv-card__title" id="about">${msg('About the animal', { id: 'sales.about' })}</h2></div>
        <div class="pv-card__body">
          ${this.animal
            ? html`<p>
                <strong>${this.animal.name}</strong>, ${labelOf(this.refs?.species ?? [], this.animal.species)}${this.animal.breed ? `, ${labelOf(this.refs?.breeds ?? [], this.animal.breed)}` : ''},
                ${msg('born', { id: 'sales.born' })} ${formatDate(this.animal.birthDate, getLocale())}
              </p>`
            : html`<p class="pv-note">${msg('Enough for a price. Nothing is stored until the customer accepts.', { id: 'sales.priceNote' })}</p>
                <div class="row">
                  <wa-select label=${msg('Species', { id: 'reference.species' })} value=${x.species} @change=${(e: Event) => setProspect({ species: value(e), breed: '' })}>
                    ${(this.refs?.species ?? []).map((s) => html`<wa-option value=${s.code}>${s.label}</wa-option>`)}
                  </wa-select>
                  <wa-select label=${msg('Breed (optional)', { id: 'sales.breed' })} value=${x.breed} ?disabled=${!breeds.length} @change=${(e: Event) => setProspect({ breed: value(e) })}>
                    ${breeds.map((b) => html`<wa-option value=${b.code}>${b.label}</wa-option>`)}
                  </wa-select>
                  <pv-date label=${msg('Date of birth', { id: 'party.birthDate' })} max=${today()} .value=${x.birthDate} @change=${(e: Event) => setProspect({ birthDate: value(e) })}></pv-date>
                </div>`}
          <div class="row">
            ${this.holder
              ? nothing
              : html`<wa-input
                  label=${msg('Postal code (optional)', { id: 'sales.postalCode' })}
                  hint=${msg('Only for the price zone; not stored.', { id: 'sales.postalCodeHint' })}
                  .value=${x.postalCode}
                  @change=${(e: Event) => setProspect({ postalCode: value(e) })}
                ></wa-input>`}
            <pv-date label=${msg('Start date', { id: 'policy.start' })} min=${today()} .value=${this.form.startDate} @change=${(e: Event) => ((this.form = { ...this.form, startDate: value(e) }), (this.compared = null))}></pv-date>
            ${this.animal || this.holder ? nothing : html`<wa-input label=${msg('Market', { id: 'claim.market' })} .value=${this.form.market} @change=${(e: Event) => ((this.form = { ...this.form, market: value(e).toUpperCase() }), (this.compared = null))}></wa-input>`}
          </div>
          <div><wa-button appearance="outlined" ?loading=${this.busy === 'compare'} @click=${() => this.compare()}>${msg('Show the prices', { id: 'sales.showPrices' })}</wa-button></div>
        </div>
      </section>

      ${this.compared ? this.comparison() : nothing}
      ${this.product() ? this.choices() : nothing}
    `;
  }

  private comparison() {
    const lang = getLocale();
    return html`<section class="pv-card" aria-labelledby="compare">
      <div class="pv-card__head"><h2 class="pv-card__title" id="compare">${msg('Products on sale', { id: 'sales.products' })}</h2></div>
      <div class="pv-card__body">
        ${this.compared!.length
          ? html`<div class="choices" role="radiogroup" aria-labelledby="compare">
              ${this.compared!.map(({ product, quote, problem }) => {
                const p = product as unknown as ProductLike;
                const v = p.content.vetCare;
                const limit = v.defaultAnnualLimit ?? v.annualLimits[0];
                const deductible = v.deductibles.find((d) => d.code === (v.defaultDeductible ?? v.deductibles[0]?.code));
                return html`<label class="pv-choice">
                  <input type="radio" name="product" .checked=${this.form.productVersion === product.id} @change=${() => this.choose(product)} />
                  <span>
                  <span class="pv-choice__title">${product.name}</span>
                  <span class="price">${quote ? `${this.money(quote.price.annualPremium)} ${msg('per year', { id: 'policy.perYear' })}` : problem ? '–' : msg('Premium given by hand', { id: 'sales.manualPrice' })}</span>
                  <span class="pv-choice__desc">
                    ${limit !== undefined ? html`${msg('Annual limit', { id: 'policy.annualLimit' })} ${this.money(limit)}<br />` : nothing}
                    ${deductible ? html`${msg('Deductible', { id: 'policy.deductible' })} ${deductible.labels?.[lang] ?? deductible.labels?.en ?? deductible.code}<br />` : nothing}
                    ${needsApplication(p) ? msg('With health questions', { id: 'sales.withQuestions' }) : msg('Without health questions', { id: 'sales.withoutQuestions' })}
                    ${problem ? html`<br />${problem}` : nothing}
                  </span>
                  </span>
                </label>`;
              })}
            </div>`
          : html`<p>${msg('No product version is on sale for this animal on the start date.', { id: 'policy.noProduct' })}</p>`}
      </div>
    </section>`;
  }

  private choices() {
    const p = this.product()!;
    const f = this.form;
    const lang = getLocale();
    const value = (e: Event) => (e.target as HTMLInputElement).value;
    const birth = this.animal?.birthDate ?? (this.prospect.birthDate || undefined);
    return html`<section class="pv-card" aria-labelledby="choices">
      <div class="pv-card__head"><h2 class="pv-card__title" id="choices">${msg('Choices', { id: 'sales.choices' })}</h2></div>
      <div class="pv-card__body">
        <div class="row">
          <wa-select label=${msg('Annual limit', { id: 'policy.annualLimit' })} value=${String(f.annualLimit ?? '')} @change=${(e: Event) => this.set({ annualLimit: Number(value(e)) })}>
            ${p.content.vetCare.annualLimits.map((l) => html`<wa-option value=${String(l)}>${this.money(l)}</wa-option>`)}
          </wa-select>
          <wa-select label=${msg('Deductible', { id: 'policy.deductible' })} value=${f.deductible} @change=${(e: Event) => this.set({ deductible: value(e) })}>
            ${p.content.vetCare.deductibles.map((d) => html`<wa-option value=${d.code}>${d.labels?.[lang] ?? d.labels?.en ?? d.code}</wa-option>`)}
          </wa-select>
          ${p.content.life
            ? html`<wa-select
                label=${msg('Life cover', { id: 'policy.life' })}
                value=${f.lifeSum === null ? 'none' : String(f.lifeSum)}
                ?disabled=${!lifeOpen(p, birth, f.startDate)}
                hint=${lifeOpen(p, birth, f.startDate) ? nothing : msg('The animal is older than the product allows for life cover.', { id: 'policy.lifeTooOld' })}
                @change=${(e: Event) => this.set({ lifeSum: value(e) === 'none' ? null : Number(value(e)) })}
              >
                <wa-option value="none">${msg('None', { id: 'policy.lifeNone' })}</wa-option>
                ${p.content.life.sums.map((l) => html`<wa-option value=${String(l)}>${this.money(l)}</wa-option>`)}
              </wa-select>`
            : nothing}
          <wa-input label=${msg('Campaign code (optional)', { id: 'policy.campaign' })} .value=${f.campaignCode} @change=${(e: Event) => this.set({ campaignCode: value(e) })}></wa-input>
        </div>
        ${this.factInputs()}
        ${p.content.tariffSeries
          ? nothing
          : html`<p>${msg('This product has no tariff: give the premium for a term.', { id: 'policy.manualPremium' })}</p>
              <wa-input label=${msg('Premium per term', { id: 'policy.premiumPerTerm' })} inputmode="decimal" .value=${f.premium} @input=${(e: Event) => this.set({ premium: value(e) }, false)}></wa-input>`}
        ${needsApplication(p)
          ? html`<p class="pv-note">${msg('This product has health questions: the answers go with an application, which may be referred to an underwriter.', { id: 'policy.needsApplicationNote' })}</p>`
          : nothing}
        ${f.startDate > latestStart(p, today()) ? html`<p class="pv-note">${problemLabel('policy.startTooFar')}</p>` : nothing}
      </div>
    </section>`;
  }

  /**
   * The facts the product's price reads that the seller gives (ADR 0045):
   * empty is not told, and the price is then as for an unknown value.
   */
  private factInputs() {
    const asked = this.asked();
    if (!asked.length) return nothing;
    const text = this.form.facts ?? {};
    const bad = badFacts(asked, text);
    const set = (key: string, v: string) => this.set({ facts: { ...text, [key]: v } });
    const value = (e: Event) => (e.target as HTMLInputElement).value;
    const lang = getLocale();
    const input = (f: PriceFactLike) => {
      const v = text[f.key] ?? '';
      const options = this.factOptions(f, lang);
      const label = this.factLabel(f);
      const hint = f.key === 'holder.paymentMethod' ? msg('Comes from the payer account once the customer is chosen.', { id: 'sales.paymentMethodHint' }) : '';
      if (!options) {
        return html`<wa-input
          label=${label}
          hint=${hint}
          inputmode=${f.type === 'integer' ? 'numeric' : 'text'}
          .value=${v}
          aria-invalid=${bad.includes(f.key) ? 'true' : 'false'}
          @change=${(e: Event) => set(f.key, value(e))}
        ></wa-input>`;
      }
      return html`<wa-select label=${label} hint=${hint} value=${v} with-clear @change=${(e: Event) => set(f.key, value(e))}>
        ${options.map((o) => html`<wa-option value=${o.code}>${o.label}</wa-option>`)}
      </wa-select>`;
    };
    return html`<fieldset>
      <legend>${msg('The price depends on', { id: 'sales.factsTitle' })}</legend>
      <p class="pv-note">${msg('What is not told is priced as unknown.', { id: 'sales.factsNote' })}</p>
      <div class="row">${asked.map(input)}</div>
    </fieldset>`;
  }

  private factLabel(f: PriceFactLike): string {
    switch (f.key) {
      case 'animal.neutered':
        return msg('Neutered', { id: 'animal.neutered' });
      case 'animal.sex':
        return msg('Sex', { id: 'animal.sex' });
      case 'holder.paymentMethod':
        return msg('Payment method', { id: 'sales.paymentMethod' });
      default:
        return f.label ?? f.key;
    }
  }

  /** The choices for a fact, or null for one typed. */
  private factOptions(f: PriceFactLike, lang: string): { code: string; label: string }[] | null {
    if (f.type === 'boolean') {
      return [
        { code: 'true', label: msg('Yes', { id: 'common.yes' }) },
        { code: 'false', label: msg('No', { id: 'common.no' }) },
      ];
    }
    if (f.key === 'animal.sex') return (this.refs?.sexes ?? []).map((x) => ({ code: x.code, label: x.label }));
    if (f.key === 'holder.paymentMethod') {
      return [
        { code: 'invoice', label: msg('Invoice', { id: 'money.invoice' }) },
        { code: 'autogiro', label: msg('Autogiro', { id: 'account.autogiro' }) },
      ];
    }
    if (f.values) return f.values.filter((x) => x.active).map((x) => ({ code: x.code, label: x.label ?? x.labels[lang] ?? x.labels.en ?? x.code }));
    return null;
  }

  /** The price as it stands, beside every step. */
  private priceCard() {
    const p = this.product();
    const q = this.quote;
    return html`<section class="pv-card pv-card--strong" aria-labelledby="price">
      <div class="pv-card__head"><h2 class="pv-card__title" id="price">${p ? (this.products.find((x) => x.id === p.id)?.name ?? p.id) : msg('Price', { id: 'policy.price' })}</h2></div>
      <div class="pv-card__body">
        ${!p
          ? html`<p>${msg('Choose a product to see its price.', { id: 'sales.choosePrice' })}</p>`
          : !p.content.tariffSeries
            ? html`<p>${this.form.premium ? `${this.form.premium} ${p.content.currency} ${msg('per term', { id: 'sales.perTerm' })}` : msg('Premium given by hand', { id: 'sales.manualPrice' })}</p>`
            : q
              ? html`<dl class="pv-dl" role="status" aria-label=${msg('Price', { id: 'policy.price' })}>
                  <div class="pv-dl__row"><dt>${msg('Base price per year', { id: 'policy.basePremium' })}</dt><dd>${this.money(q.price.basePremium)}</dd></div>
                  ${lifePremiumOf(q.price.breakdown) !== null
                    ? html`<div class="pv-dl__row"><dt>${msg('Of which life cover per year, before price terms', { id: 'policy.lifePremium' })}</dt><dd>${this.money(lifePremiumOf(q.price.breakdown)!)}</dd></div>`
                    : nothing}
                  <div class="pv-dl__row pv-dl__row--total"><dt>${msg('Premium per year', { id: 'policy.annualPremium' })}</dt><dd>${this.money(q.price.annualPremium)}</dd></div>
                  <div class="pv-dl__row"><dt>${msg('For this term', { id: 'policy.termPremium' })} (${q.startDate} – ${q.endDate})</dt><dd>${this.money(q.price.termPremium)}</dd></div>
                  ${q.underwriting ? html`<div class="pv-dl__row"><dt>${msg('The answers would give', { id: 'policy.wouldGive' })}</dt><dd>${underwritingLabel(q.underwriting.outcome)}</dd></div>` : nothing}
                </dl>`
              : html`<p>–</p>`}
        ${this.taking
          ? html`<p class="pv-note">${msg('The offer', { id: 'sales.theOffer' })} <span class="pv-mono">${this.taking.id}</span>: ${this.money(this.taking.premium.amount)} ${msg('for the first term', { id: 'sales.offerFirstTerm' })}</p>`
          : nothing}
        ${this.form.animalId ? nothing : html`<p class="pv-note">${msg('A price indication: the price is counted again for the customer and the animal before the policy is issued.', { id: 'sales.indicationNote' })}</p>`}
      </div>
    </section>`;
  }

  // Step 2: the customer, found or registered.
  private customerStep() {
    const value = (e: Event) => (e.target as HTMLInputElement).value;
    if (this.holder) {
      const status = partyStatus(this.holder, today());
      return html`<section class="pv-card pv-card--strong" aria-labelledby="customer">
        <div class="pv-card__head"><h2 class="pv-card__title" id="customer">${displayName(this.holder)}</h2><span class="pv-card__meta pv-mono">${this.holder.id}</span></div>
        <div class="pv-card__body">
          <p>${[this.holder.email, this.holder.phone, this.holder.address ? `${this.holder.address.street}, ${this.holder.address.postalCode} ${this.holder.address.city}` : ''].filter(Boolean).join(' · ') || '–'}</p>
          ${status !== 'active' ? html`<wa-callout variant="danger">${problemLabel('sales.holderBlocked')}</wa-callout>` : nothing}
          <div><wa-button appearance="outlined" size="small" @click=${() => this.clearHolder()}>${msg('Another customer', { id: 'sales.otherCustomer' })}</wa-button></div>
        </div>
      </section>`;
    }
    if (this.newParty) return this.newPartyForm();
    return html`<section class="pv-card" aria-labelledby="find">
      <div class="pv-card__head"><h2 class="pv-card__title" id="find">${msg('Find the customer', { id: 'sales.findCustomer' })}</h2></div>
      <form class="pv-card__body" @submit=${(e: Event) => (e.preventDefault(), void this.findParty())}>
        <div class="row">
          <wa-select label=${msg('Search by', { id: 'sales.searchBy' })} value=${this.search.type} @change=${(e: Event) => (this.search = { ...this.search, type: value(e) as 'personal-number' | 'text' })}>
            <wa-option value="personal-number">${msg('Personal number', { id: 'party.personalNumber' })}</wa-option>
            <wa-option value="text">${msg('Name or email', { id: 'sales.nameOrEmail' })}</wa-option>
          </wa-select>
          <wa-input label=${msg('Search', { id: 'sales.search' })} autocomplete="off" .value=${this.search.value} @input=${(e: Event) => (this.search = { ...this.search, value: value(e) })}></wa-input>
        </div>
        <div class="actions">
          <wa-button type="submit" appearance="outlined" ?loading=${this.busy === 'find'}>${msg('Search', { id: 'sales.search' })}</wa-button>
          <wa-button appearance="plain" @click=${() => this.startParty()}>${msg('New customer', { id: 'sales.newCustomer' })}</wa-button>
        </div>
        ${this.found
          ? this.found.length
            ? html`<div class="choices">
                ${this.found.map(
                  (p) => html`<button type="button" class="pv-choice" @click=${() => this.chooseHolder(p.id)}>
<span><span class="pv-choice__title">${displayName(p)}</span>
                    <span class="pv-choice__desc">${[p.address?.city, p.email].filter(Boolean).join(' · ')}<br /><span class="pv-mono">${p.id}</span></span></span>
                  </button>`,
                )}
              </div>`
            : html`<p>${msg('No customer found. Register the customer instead.', { id: 'sales.noneFound' })}</p>`
          : nothing}
      </form>
    </section>`;
  }

  private startParty() {
    const form = { ...emptyParty(this.form.market), ...(this.prospect.postalCode ? { postalCode: this.prospect.postalCode } : {}) };
    const identifier: IdentifierForm = { type: 'personal-number', country: this.form.market, value: this.search.type === 'personal-number' ? this.search.value : '' };
    this.newParty = { form, identifier };
  }

  private newPartyForm() {
    const np = this.newParty!;
    const set = (patch: Partial<PartyForm>) => {
      this.newParty = { ...np, form: { ...np.form, ...patch } };
      this.keys.done('party');
    };
    return html`<section class="pv-card" aria-labelledby="register-party">
      <div class="pv-card__head"><h2 class="pv-card__title" id="register-party">${msg('New customer', { id: 'sales.newCustomer' })}</h2></div>
      <div class="pv-card__body">
        ${partyFields(np.form, set, { fixed: false })}
        <div class="row">
          <wa-input
            label=${msg('Personal number', { id: 'party.personalNumber' })}
            autocomplete="off"
            .value=${np.identifier.value}
            @input=${(e: Event) => (this.newParty = { ...np, identifier: { ...np.identifier, type: np.form.kind === 'person' ? 'personal-number' : 'organization-number', country: np.form.market, value: (e.target as HTMLInputElement).value } })}
          ></wa-input>
        </div>
        <div class="actions">
          <wa-button variant="brand" ?loading=${this.busy === 'party'} @click=${() => this.registerParty()}>${msg('Register the customer', { id: 'sales.registerCustomer' })}</wa-button>
          <wa-button appearance="plain" @click=${() => (this.newParty = null)}>${msg('Cancel', { id: 'common.cancel' })}</wa-button>
        </div>
      </div>
    </section>`;
  }

  private clearHolder() {
    this.holder = null;
    this.holderAnimals = [];
    this.form = { ...this.form, policyholderPartyId: '' };
    void this.requote();
  }

  private async findParty() {
    const v = this.search.value.trim();
    if (!v) return;
    this.busy = 'find';
    const body = this.search.type === 'text' ? { text: v } : { type: 'personal-number' as const, country: this.form.market, value: v };
    const { data, error } = await this.api.POST('/v1/parties/searches', { body: body as never });
    this.busy = '';
    this.found = (data?.items ?? []) as PartyRecord[];
    this.notice = error ? { variant: 'danger', text: (error as { title?: string }).title ?? msg('Something went wrong.', { id: 'common.error' }) } : null;
  }

  private async registerParty() {
    const np = this.newParty!;
    this.shown = partyProblems(np.form);
    if (this.shown.length) return;
    this.busy = 'party';
    let created: { id: string } | undefined;
    const { ok, notice } = await act(
      async () => {
        const r = await this.api.POST('/v1/parties', {
          params: { header: { 'Idempotency-Key': this.keys.for('party') } },
          body: registerBody(np.form, np.identifier.value.trim() ? np.identifier : null) as never,
        });
        created = r.data;
        return r;
      },
      () => ({ variant: 'success', text: msg('The customer is registered.', { id: 'sales.customerRegistered' }) }),
    );
    this.busy = '';
    this.notice = notice;
    if (ok && created) {
      this.keys.done('party');
      await this.chooseHolder(created.id);
    }
  }

  // Step 3: the animal, chosen among the customer's or registered.
  private animalStep() {
    const species = this.animal?.species ?? this.prospect.species;
    const insured = this.animal ? insuredFrom(this.animalPolicies, this.form.startDate) : null;
    if (this.newAnimal) return this.newAnimalForm();
    const theirs = this.holderAnimals.filter((a) => !species || a.species === species);
    return html`<section class="pv-card" aria-labelledby="animal">
      <div class="pv-card__head"><h2 class="pv-card__title" id="animal">${msg("The customer's animals", { id: 'sales.theirAnimals' })}</h2></div>
      <div class="pv-card__body">
        ${theirs.length
          ? html`<div class="choices" role="radiogroup" aria-labelledby="animal">
              ${theirs.map(
                (a) => html`<label class="pv-choice">
                  <input type="radio" name="animal" .checked=${this.form.animalId === a.id} @change=${() => this.chooseAnimal(a.id)} />
<span><span class="pv-choice__title">${a.name}</span>
                  <span class="pv-choice__desc">${labelOf(this.refs?.species ?? [], a.species)}, ${msg('born', { id: 'sales.born' })} ${formatDate(a.birthDate, getLocale())}<br /><span class="pv-mono">${a.id}</span></span></span>
                </label>`,
              )}
            </div>`
          : html`<p>${msg('The customer has no animal of this species yet.', { id: 'sales.noAnimal' })}</p>`}
        ${this.animal && !theirs.some((a) => a.id === this.animal!.id)
          ? html`<p><strong>${this.animal.name}</strong> <span class="pv-mono">${this.animal.id}</span></p>`
          : nothing}
        ${insured
          ? html`<p class="pv-note" role="status">
              ${msg('The animal is insured already by', { id: 'policy.insuredBy' })} <span class="pv-mono">${insured.policyId}</span>.
              ${msg('A new policy may start on', { id: 'policy.freeFrom' })} ${formatDate(insured.freeFrom, getLocale())}.
            </p>`
          : nothing}
        <div><wa-button appearance="outlined" size="small" @click=${() => this.startAnimal()}>${msg('Register a new animal', { id: 'sales.newAnimal' })}</wa-button></div>
      </div>
    </section>`;
  }

  private startAnimal() {
    const x = this.prospect;
    // What the seller was told for the price (ADR 0045) is filled in too.
    const told = this.form.facts ?? {};
    this.newAnimal = {
      ...emptyAnimal(today(), this.form.policyholderPartyId, this.form.market),
      species: x.species,
      breed: x.breed,
      birthDate: x.birthDate,
      ...(told['animal.sex'] ? { sex: told['animal.sex'] } : {}),
      ...(told['animal.neutered'] ? { neutered: told['animal.neutered'] === 'true' } : {}),
    };
  }

  private newAnimalForm() {
    const set = (patch: Partial<AnimalForm>) => {
      this.newAnimal = { ...this.newAnimal!, ...patch };
      this.keys.done('animal');
    };
    return html`<section class="pv-card" aria-labelledby="register-animal">
      <div class="pv-card__head"><h2 class="pv-card__title" id="register-animal">${msg('Register a new animal', { id: 'sales.newAnimal' })}</h2></div>
      <div class="pv-card__body">
        <p>
          ${labelOf(this.refs?.species ?? [], this.prospect.species)}${this.prospect.breed ? `, ${labelOf(this.refs?.breeds ?? [], this.prospect.breed)}` : ''},
          ${msg('born', { id: 'sales.born' })} ${formatDate(this.prospect.birthDate, getLocale())}.
          <a href="#" @click=${(e: Event) => (e.preventDefault(), this.go('price'))}>${msg('Change in the price step', { id: 'sales.changeInPrice' })}</a>
        </p>
        ${animalFields(this.newAnimal!, this.refs, set, { correcting: false, fromPrice: { breed: !!this.prospect.breed } })}
        <div class="row">
          <wa-input label=${msg('Microchip (optional)', { id: 'animal.chipOptional' })} hint=${msg('15 digits', { id: 'animal.chipHint' })} .value=${this.newAnimal!.microchip} @input=${(e: Event) => set({ microchip: (e.target as HTMLInputElement).value })}></wa-input>
        </div>
        <div class="actions">
          <wa-button variant="brand" ?loading=${this.busy === 'animal'} @click=${() => this.registerAnimal()}>${msg('Register the animal', { id: 'animal.submitRegister' })}</wa-button>
          <wa-button appearance="plain" @click=${() => (this.newAnimal = null)}>${msg('Cancel', { id: 'common.cancel' })}</wa-button>
        </div>
      </div>
    </section>`;
  }

  /** The animal's price fields told for the price, stored with the animal it is registered as (ADR 0045). */
  private animalFieldsTold(): { fields?: Record<string, FactValue> } {
    const fields = fieldsOf(this.factsGiven(), 'animal.field.');
    return Object.keys(fields).length ? { fields } : {};
  }

  private async registerAnimal() {
    // Species, breed and birth date as the price step has them now: the form does not ask for them again.
    const x = this.prospect;
    const a: AnimalForm = { ...this.newAnimal!, species: x.species, birthDate: x.birthDate, ...(x.breed ? { breed: x.breed } : {}) };
    this.shown = animalProblems(a, today());
    if (this.shown.length) return;
    this.busy = 'animal';
    let created: { id: string } | undefined;
    const { ok, notice } = await act(
      async () => {
        const r = await this.api.POST('/v1/animals', { params: { header: { 'Idempotency-Key': this.keys.for('animal') } }, body: { ...registerAnimalBody(a), ...this.animalFieldsTold() } as never });
        created = r.data;
        return r;
      },
      () => ({ variant: 'success', text: msg('The animal is registered.', { id: 'animal.registered' }) }),
    );
    this.busy = '';
    this.notice = notice;
    if (ok && created) {
      this.keys.done('animal');
      await this.chooseHolder(this.form.policyholderPartyId);
      await this.chooseAnimal(created.id);
    }
  }

  // Step 4: the health questions, read aloud.
  private healthStep() {
    const value = (e: Event) => (e.target as HTMLInputElement).value;
    const answer = (i: number, patch: Partial<AnswerForm>) => {
      this.answers = this.answers.map((a, j) => (j === i ? { ...a, ...patch } : a));
      this.keys.done('issue');
      void this.requote();
    };
    return html`<section class="pv-card" aria-labelledby="health">
      <div class="pv-card__head"><h2 class="pv-card__title" id="health">${msg('Health questions', { id: 'policy.health' })}</h2></div>
      <div class="pv-card__body">
        <p class="pv-note">${msg('Read each question to the customer as it stands.', { id: 'sales.readQuestions' })}</p>
        ${this.questions.map(
          (q, i) => html`<fieldset>
            <legend>${q.label ?? q.id}</legend>
            <div class="row">
              <label class="pv-choice"><input type="radio" name=${`q-${i}`} .checked=${this.answers[i]?.value === true} @change=${() => answer(i, { value: true })} /><span class="pv-choice__title">${msg('Yes', { id: 'common.yes' })}</span></label>
              <label class="pv-choice"><input type="radio" name=${`q-${i}`} .checked=${this.answers[i]?.value === false} @change=${() => answer(i, { value: false })} /><span class="pv-choice__title">${msg('No', { id: 'common.no' })}</span></label>
            </div>
            ${q.type === 'diagnoses' && this.answers[i]?.value === true
              ? html`<wa-input
                  label=${msg('Diagnosis codes', { id: 'policy.diagnosisCodes' })}
                  hint=${msg('Separated by commas, e.g. ORA-OTIT', { id: 'policy.diagnosisHint' })}
                  .value=${this.answers[i]!.diagnoses}
                  @change=${(e: Event) => answer(i, { diagnoses: value(e) })}
                ></wa-input>`
              : nothing}
          </fieldset>`,
        )}
      </div>
    </section>`;
  }

  // Step 5: what the customer was given, and how they accepted.
  private acceptanceStep() {
    const f = this.form;
    const p = this.product();
    const value = (e: Event) => (e.target as HTMLInputElement).value;
    return html`<section class="pv-card" aria-labelledby="acceptance">
      <div class="pv-card__head"><h2 class="pv-card__title" id="acceptance">${msg('Information and acceptance', { id: 'sales.acceptance' })}</h2></div>
      <div class="pv-card__body">
        ${p?.content.documents?.length
          ? html`<fieldset>
              <legend>${msg('Documents the customer was shown', { id: 'policy.documents' })}</legend>
              <p class="pv-note">${msg('The terms and the pre-contract information reach the customer before they accept, e.g. by email during the call.', { id: 'sales.documentsNote' })}</p>
              ${p.content.documents.map((d) => {
                const key = `${d.type}:${d.language}`;
                return html`<wa-checkbox
                  ?checked=${f.documents.includes(key)}
                  @change=${(e: Event) => this.set({ documents: (e.target as HTMLInputElement).checked ? [...f.documents, key] : f.documents.filter((x) => x !== key) }, false)}
                  >${documentLabel(d.type)} (${d.language})</wa-checkbox
                >`;
              })}
            </fieldset>`
          : nothing}
        <div class="row">
          <wa-select label=${msg('Channel', { id: 'claims.col.channel' })} value=${f.channel} @change=${(e: Event) => this.set({ channel: value(e) }, false)}>
            ${CHANNELS.map((c) => html`<wa-option value=${c}>${channelLabelFor(c)}</wa-option>`)}
          </wa-select>
          <wa-input type="datetime-local" label=${msg('Accepted', { id: 'policy.acceptedAt' })} .value=${f.acceptedAt} @input=${(e: Event) => this.set({ acceptedAt: value(e) }, false)}></wa-input>
          <wa-input label=${msg('Reference (optional)', { id: 'policy.reference' })} hint=${msg('e.g. a call or a signing reference', { id: 'policy.referenceHint' })} .value=${f.reference} @input=${(e: Event) => this.set({ reference: value(e) }, false)}></wa-input>
        </div>
      </div>
    </section>`;
  }

  // Step 6: how often the customer pays.
  private paymentStep() {
    const p = this.product();
    const intervals = p ? paymentIntervalsOf(p) : ['year'];
    return html`<section class="pv-card" aria-labelledby="payment">
      <div class="pv-card__head"><h2 class="pv-card__title" id="payment">${msg('Payment', { id: 'sales.payment' })}</h2></div>
      <div class="pv-card__body">
        <div class="choices" role="radiogroup" aria-labelledby="payment">
          ${intervals.map(
            (i) => html`<label class="pv-choice">
              <input type="radio" name="interval" .checked=${this.form.paymentInterval === i} @change=${() => this.set({ paymentInterval: i }, this.read.facts.some((x) => x.key === 'term.paymentInterval'))} />
              <span class="pv-choice__title">${paymentIntervalLabel(i)}</span>
            </label>`,
          )}
        </div>
        <p class="pv-note">${msg('The customer pays by invoice. Direct debit is added afterwards on the payer account, once the customer has signed a mandate.', { id: 'sales.paymentNote' })}</p>
      </div>
    </section>`;
  }

  // Step 7: everything that is issued, to read aloud.
  private summaryStep() {
    const f = this.form;
    const p = this.product();
    const q = this.quote;
    const lang = getLocale();
    const deductible = p?.content.vetCare.deductibles.find((d) => d.code === f.deductible);
    const row = (dt: string, dd: unknown) => html`<div class="pv-dl__row"><dt>${dt}</dt><dd>${dd}</dd></div>`;
    const docs = (p?.content.documents ?? []).filter((d) => f.documents.includes(`${d.type}:${d.language}`));
    return html`<section class="pv-card pv-card--strong" aria-labelledby="summary">
      <div class="pv-card__head"><h2 class="pv-card__title" id="summary">${msg('Read this to the customer', { id: 'sales.readAloud' })}</h2></div>
      <div class="pv-card__body read">
        ${priceChanged(this.indication, q?.price.annualPremium ?? null)
          ? html`<wa-callout variant="warning" role="status"
              >${msg('The price differs from the indication', { id: 'sales.priceChanged' })}: ${this.money(this.indication!)} → ${this.money(q!.price.annualPremium)}
              ${msg('per year', { id: 'policy.perYear' })}. ${msg('Tell the customer before issuing.', { id: 'sales.tellCustomer' })}</wa-callout
            >`
          : nothing}
        ${this.taking ? this.offerHolds() : nothing}
        <dl class="pv-dl">
          ${row(msg('Customer', { id: 'sales.customer' }), displayName(this.holder))}
          ${row(msg('Animal', { id: 'sales.animal' }), this.animal ? `${this.animal.name}, ${labelOf(this.refs?.species ?? [], this.animal.species)}` : '–')}
          ${row(msg('Product', { id: 'policy.product' }), this.products.find((x) => x.id === f.productVersion)?.name ?? f.productVersion)}
          ${row(msg('Period', { id: 'sales.period' }), q ? `${formatDate(q.startDate, lang)} – ${formatDate(q.endDate, lang)}` : formatDate(f.startDate, lang))}
          ${f.annualLimit !== null ? row(msg('Annual limit', { id: 'policy.annualLimit' }), this.money(f.annualLimit)) : nothing}
          ${deductible ? row(msg('Deductible', { id: 'policy.deductible' }), deductible.labels?.[lang] ?? deductible.labels?.en ?? deductible.code) : nothing}
          ${p?.content.life ? row(msg('Life cover', { id: 'policy.life' }), f.lifeSum === null ? msg('None', { id: 'policy.lifeNone' }) : this.money(f.lifeSum)) : nothing}
          ${f.campaignCode.trim() ? row(msg('Campaign code', { id: 'sales.campaign' }), f.campaignCode.trim().toUpperCase()) : nothing}
          ${row(msg('Pays', { id: 'policy.paymentInterval' }), paymentIntervalLabel(f.paymentInterval || 'year'))}
          ${q?.underwriting ? row(msg('The answers would give', { id: 'policy.wouldGive' }), underwritingLabel(q.underwriting.outcome)) : nothing}
          ${row(msg('Accepted', { id: 'policy.acceptedAt' }), `${channelLabelFor(f.channel)}, ${f.acceptedAt.replace('T', ' ')}`)}
          ${docs.length ? row(msg('Documents the customer was shown', { id: 'policy.documents' }), docs.map((d) => documentLabel(d.type)).join(', ')) : nothing}
          ${q
            ? html`<div class="pv-dl__row pv-dl__row--total"><dt>${msg('Premium per year', { id: 'policy.annualPremium' })}</dt><dd>${this.money(q.price.annualPremium)}</dd></div>
                ${row(msg('For this term', { id: 'policy.termPremium' }), this.money(q.price.termPremium))}`
            : p && !p.content.tariffSeries
              ? row(msg('Premium per term', { id: 'policy.premiumPerTerm' }), `${f.premium} ${p.content.currency}`)
              : nothing}
        </dl>
        ${needsApplication(p)
          ? html`<p class="pv-note">${msg('The answers go with an application. It may be accepted at once, referred to an underwriter or declined.', { id: 'sales.applicationNote' })}</p>`
          : nothing}
      </div>
    </section>`;
  }

  // Step 8: what became of it.
  private resultStep() {
    const link = (path: string, text: string) => html`<a href=${path} @click=${(e: Event) => (e.preventDefault(), navigate(path))} class="pv-mono">${text}</a>`;
    const a = this.application;
    const policyId = this.policyId || a?.policyId || a?.decision?.policyId || '';
    let title: string;
    let text: unknown;
    if (!a) {
      title = msg('The policy is issued.', { id: 'policy.issued' });
      text = html`${msg('Policy', { id: 'claims.col.policy' })}: ${link(`/policies/${encodeURIComponent(policyId)}`, policyId)}. ${msg('The customer gets the policy letter.', { id: 'sales.letter' })}`;
    } else if (a.status === 'accepted') {
      title = msg('The application is accepted, and the policy is issued.', { id: 'sales.accepted' });
      text = html`${msg('Policy', { id: 'claims.col.policy' })}: ${policyId ? link(`/policies/${encodeURIComponent(policyId)}`, policyId) : '–'}. ${msg('The customer gets the policy letter.', { id: 'sales.letter' })}`;
    } else if (a.status === 'referred') {
      title = msg('The application waits for an underwriter.', { id: 'sales.referred' });
      text = html`${msg('Tell the customer that they get an answer by', { id: 'sales.answerBy' })} ${a.deadline ? formatDate(a.deadline, getLocale()) : '–'}.
        ${link(`/applications/${encodeURIComponent(a.id)}`, a.id)}`;
    } else {
      title = msg('The application is declined.', { id: 'sales.declined' });
      text = html`${msg('The customer gets a letter with the reasons and how to have the decision reviewed.', { id: 'sales.declinedNote' })} ${link(`/applications/${encodeURIComponent(a.id)}`, a.id)}`;
    }
    return html`<section class="pv-card pv-card--strong" aria-labelledby="result" role="status">
      <div class="pv-card__head"><h2 class="pv-card__title" id="result">${title}</h2></div>
      <div class="pv-card__body">
        <p>${text}</p>
        <div><wa-button appearance="outlined" @click=${() => this.restart()}>${msg('Another new policy', { id: 'sales.again' })}</wa-button></div>
      </div>
    </section>`;
  }

  private restart() {
    history.replaceState(null, '', '/policies/new');
    this.offering = null;
    this.sent = null;
    this.taking = null;
    this.step = 'price';
    this.form = emptyIssue(today(), nowLocal());
    this.prospect = emptyProspect();
    this.products = [];
    this.compared = null;
    this.quote = null;
    this.indication = null;
    this.holder = null;
    this.found = null;
    this.animal = null;
    this.holderAnimals = [];
    this.animalPolicies = [];
    this.questions = [];
    this.answers = [];
    this.application = null;
    this.policyId = '';
    this.notice = null;
    this.keys = new IdempotencyKeys();
  }

  // Send as offer (ADR 0047): the price from the first step, to a customer or to a name and email address.
  private offerStep() {
    const o = this.offering!;
    const p = this.product()!;
    const set = (patch: Partial<OfferForm>) => (this.offering = { ...o, ...patch });
    const value = (e: Event) => (e.target as HTMLInputElement).value;
    const languages = [...new Set((p.content.documents ?? []).map((d) => d.language))];
    return html`<section class="pv-card pv-card--strong" aria-labelledby="offer">
      <div class="pv-card__head"><h2 class="pv-card__title" id="offer">${msg('Send as offer', { id: 'sales.sendOffer' })}</h2></div>
      <div class="pv-card__body">
        <p class="pv-note">
          ${msg('The price holds until the offer\'s last day. The document system mails it with a link to the PDF. No customer and no animal are registered.', { id: 'sales.offerNote' })}
        </p>
        ${this.holder
          ? html`<p>${msg('To the customer', { id: 'sales.offerToCustomer' })} <strong>${displayName(this.holder)}</strong>, ${msg('at the customer\'s email address.', { id: 'sales.offerCustomerEmail' })}</p>`
          : html`<div class="row">
              <wa-input label=${msg('Name', { id: 'sales.offerName' })} autocomplete="off" .value=${o.name} @input=${(e: Event) => set({ name: value(e) })}></wa-input>
              <wa-input label=${msg('Email address', { id: 'sales.offerEmail' })} type="email" autocomplete="off" .value=${o.email} @input=${(e: Event) => set({ email: value(e) })}></wa-input>
              <wa-select label=${msg('Language', { id: 'nav.language' })} value=${o.language} @change=${(e: Event) => set({ language: value(e) })}>
                <wa-option value="">${msg('The market\'s', { id: 'sales.offerMarketLanguage' })}</wa-option>
                ${languages.map((l) => html`<wa-option value=${l}>${l}</wa-option>`)}
              </wa-select>
            </div>`}
        <div class="row">
          <wa-select label=${msg('Asked for by', { id: 'offer.requestedVia' })} value=${o.requestedVia} @change=${(e: Event) => set({ requestedVia: value(e) as OfferForm['requestedVia'] })}>
            ${REQUESTED_VIA.map((v) => html`<wa-option value=${v}>${requestedViaLabel(v)}</wa-option>`)}
          </wa-select>
          ${this.animal
            ? nothing
            : html`<wa-input label=${msg('The animal\'s name (optional)', { id: 'sales.offerAnimalName' })} .value=${o.animalName} @input=${(e: Event) => set({ animalName: value(e) })}></wa-input>`}
        </div>
      </div>
    </section>`;
  }

  private offerNavigation() {
    return html`<div class="nav">
      <wa-button appearance="outlined" @click=${() => ((this.offering = null), (this.shown = []))}>${msg('Back', { id: 'sales.back' })}</wa-button>
      <wa-button variant="brand" ?loading=${this.busy === 'offer'} @click=${() => this.sendOffer()}>${msg('Send the offer', { id: 'sales.sendOfferSubmit' })}</wa-button>
    </div>`;
  }

  /**
   * The facts for an offer: as for the price, and for a registered animal its
   * facts from the register, since the offer holds the animal as told.
   */
  private offerFacts(): Record<string, FactValue> {
    const out = this.factsGiven({ interval: false });
    const a = this.animal;
    const read = new Set(this.read.facts.map((f) => f.key));
    if (a) {
      if (a.sex && read.has('animal.sex')) out['animal.sex'] = a.sex;
      if (a.neutered !== undefined && read.has('animal.neutered')) out['animal.neutered'] = a.neutered;
      for (const [k, v] of Object.entries(a.fields ?? {})) if (read.has(`animal.field.${k}`)) out[`animal.field.${k}`] = v;
    }
    return out;
  }

  private async sendOffer() {
    const p = this.product();
    const o = this.offering!;
    this.shown = offerFormProblems(o, !!this.holder);
    if (this.shown.length || !p) return;
    this.busy = 'offer';
    let created: (Offer & { pdfProblem?: string }) | undefined;
    const { ok, notice } = await act(
      async () => {
        const r = await this.api.POST('/v1/offers', {
          params: { header: { 'Idempotency-Key': this.keys.for('offer') } },
          body: offerBody(this.form, p, this.prospect, o, this.animal, this.offerFacts()) as never,
        });
        created = r.data as (Offer & { pdfProblem?: string }) | undefined;
        return r;
      },
      () => ({ variant: 'success', text: msg('The offer is sent.', { id: 'sales.offerSent' }) }),
    );
    this.busy = '';
    if (!ok || !created) {
      this.notice = notice;
      return;
    }
    this.keys.done('offer');
    this.notice = null;
    this.sent = { offer: created, ...(created.pdfProblem ? { pdfProblem: created.pdfProblem } : {}) };
  }

  private offerSentStep() {
    const { offer, pdfProblem } = this.sent!;
    const path = `/offers/${encodeURIComponent(offer.id)}`;
    return html`<section class="pv-card pv-card--strong" aria-labelledby="sent" role="status">
      <div class="pv-card__head"><h2 class="pv-card__title" id="sent">${msg('The offer is made.', { id: 'sales.offerMade' })}</h2></div>
      <div class="pv-card__body">
        <p>
          ${msg('Offer', { id: 'offer.title' })}: <a href=${path} class="pv-mono" @click=${(e: Event) => (e.preventDefault(), navigate(path))}>${offer.id}</a>.
          ${msg('The price holds until', { id: 'sales.offerHoldsUntil' })} ${formatDate(offer.validUntil, getLocale())}.
        </p>
        ${pdfProblem
          ? html`<wa-callout variant="warning">${msg('The PDF could not be made, so the mail waits. Make it on the offer\'s page.', { id: 'sales.offerNoPdf' })}</wa-callout>`
          : html`<p>${msg('The document system sends the mail with a link to the PDF. The offer\'s page shows when it is sent and opened.', { id: 'sales.offerMail' })}</p>`}
        <div><wa-button appearance="outlined" @click=${() => this.restart()}>${msg('Another new policy', { id: 'sales.again' })}</wa-button></div>
      </div>
    </section>`;
  }

  /** Whether the offer's price holds for what is about to be taken out, as the API will decide it. */
  private offerHolds() {
    const o = this.taking!;
    const diff = offerDifferences(o, this.form, this.animal, this.quote?.price.facts.zone);
    return diff.length
      ? html`<wa-callout variant="warning" role="status"
          >${msg('The offer\'s price does not hold', { id: 'sales.offerNotHeld' })} (${diff.map((d) => offerDifferenceLabel(d)).join(', ')}).
          ${msg('The tariff\'s price applies.', { id: 'sales.offerTariff' })}</wa-callout
        >`
      : html`<wa-callout variant="neutral" role="status"
          >${msg('From offer', { id: 'policy.fromOffer' })} <span class="pv-mono">${o.id}</span>: ${msg('its price holds', { id: 'sales.offerHeld' })},
          ${this.money(o.premium.amount)} ${msg('for the first term', { id: 'sales.offerFirstTerm' })}.</wa-callout
        >`;
  }

  private async submit() {
    const p = this.product();
    this.shown = stepProblems('summary', this.state(), today(), nowLocal());
    if (this.shown.length || !p) return;
    const application = needsApplication(p);
    this.busy = 'issue';
    let created: { id: string } | undefined;
    const { ok, notice } = await act(
      async () => {
        const params = { params: { header: { 'Idempotency-Key': this.keys.for('issue') } } };
        const r = application
          ? await this.api.POST('/v1/applications', { ...params, body: applicationBody(this.form, p, this.answers, fieldsOf(this.factsGiven(), 'policy.field.')) as never })
          : await this.api.POST('/v1/policies', { ...params, body: issueBody(this.form, p, fieldsOf(this.factsGiven(), 'policy.field.')) as never });
        created = r.data;
        return r;
      },
      () => ({ variant: 'success', text: msg('The policy is issued.', { id: 'policy.issued' }) }),
    );
    this.busy = '';
    if (!ok || !created) {
      this.notice = notice;
      return;
    }
    this.keys.done('issue');
    if (application) {
      const { data } = await this.api.GET('/v1/applications/{applicationId}', { params: { path: { applicationId: created.id } } });
      this.application = (data as Application | undefined) ?? ({ id: created.id, status: 'referred' } as Application);
    } else this.policyId = created.id;
    this.notice = null;
    this.step = 'result';
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'pv-policy-issue': PolicyIssue;
  }
}
