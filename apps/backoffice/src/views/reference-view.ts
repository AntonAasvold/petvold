/**
 * <pv-reference-data>: species, breeds, sexes (ADR 0022) and the insurer's
 * price fields (ADR 0045), with their labels in every language, whether they
 * are offered for new data, and their history. A change is a new revision with
 * a reason; a code never changes, and an inactive one stays readable for what
 * is stored. A price field keeps where it applies and its type.
 */
import { LitElement, css, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { msg, updateWhenLocaleChanges } from '@lit/localize';
import '@awesome.me/webawesome/dist/components/tab-group/tab-group.js';
import '@awesome.me/webawesome/dist/components/tab/tab.js';
import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/callout/callout.js';
import '@awesome.me/webawesome/dist/components/input/input.js';
import '@awesome.me/webawesome/dist/components/textarea/textarea.js';
import '@awesome.me/webawesome/dist/components/checkbox/checkbox.js';
import '@awesome.me/webawesome/dist/components/select/select.js';
import '@awesome.me/webawesome/dist/components/option/option.js';
import { unwrap, type Api } from '../api/client.ts';
import type { components } from '../api/schema';
import { act, type Notice } from '../actions.ts';
import '../components/data-grid.ts';
import type { Column } from '../components/data-grid.ts';
import { formatDateTime } from '../format.ts';
import { getLocale } from '../i18n.ts';
import { tabFromUrl } from '../overview-logic.ts';
import type { Me } from '../permissions.ts';
import { REFERENCE_KINDS, referenceBody, referenceProblems, suggestCode, type ReferenceForm, type ReferenceKind, type ReferenceProblem } from '../reference-logic.ts';
import { pvComponents } from '../styles/pv-components.ts';
import { definitionFormFrom, emptyDefinition, type DefinitionForm } from '../price-field-logic.ts';
import { forgetPriceFields } from '../reference.ts';

type Item = components['schemas']['ReferenceItem'];

/** The languages the form always offers; a code's other languages are kept and shown too. */
const LANGUAGES = ['sv', 'en'];
const value = (e: Event) => (e.target as HTMLInputElement).value;
const empty = (): ReferenceForm => ({ code: '', labels: { sv: '', en: '' }, parent: '', active: true, reason: '', definition: emptyDefinition() });

@customElement('pv-reference-data')
export class ReferenceView extends LitElement {
  @property({ attribute: false }) api!: Api;
  @property({ attribute: false }) me: Me | null = null;
  @state() private kind: ReferenceKind = 'species';
  @state() private items: Item[] = [];
  @state() private species: Item[] = [];
  @state() private selected: Item | null = null;
  @state() private revisions: Item[] = [];
  @state() private form: ReferenceForm = empty();
  @state() private shown: ReferenceProblem[] = [];
  @state() private notice: Notice | null = null;
  @state() private loading = false;
  @state() private busy = false;

  constructor() {
    super();
    updateWhenLocaleChanges(this);
  }

  static styles = [
    pvComponents,
    css`
      h2 {
        margin-top: 0;
      }
      wa-tab-group {
        margin-bottom: var(--space-4);
      }
      .cols {
        display: flex;
        flex-wrap: wrap;
        align-items: flex-start;
        gap: var(--space-6);
      }
      .list {
        flex: 999 1 520px;
        min-width: 0;
      }
      .side {
        flex: 1 1 340px;
        max-width: 420px;
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: var(--space-4);
      }
      form {
        display: flex;
        flex-direction: column;
        gap: var(--space-3);
      }
      .pv-card__body p {
        margin: 0;
      }
      @media (max-width: 52rem) {
        .side {
          max-width: none;
        }
      }
    `,
  ];

  connectedCallback(): void {
    super.connectedCallback();
    this.kind = tabFromUrl(location.search, REFERENCE_KINDS) ?? this.kind;
    void this.load();
  }

  private async load() {
    this.loading = true;
    const [items, species] = await Promise.all([
      unwrap(this.api.GET('/v1/reference-data/{kind}', { params: { path: { kind: this.kind } } })),
      this.kind === 'breed' ? unwrap(this.api.GET('/v1/reference-data/{kind}', { params: { path: { kind: 'species' } } })) : Promise.resolve({ items: this.species }),
    ]).catch(() => [{ items: [] as Item[] }, { items: [] as Item[] }] as const);
    this.items = items.items;
    this.species = species.items;
    this.loading = false;
  }

  private show(kind: ReferenceKind) {
    this.kind = kind;
    this.select(null);
    this.notice = null;
    void this.load();
  }

  private async select(item: Item | null) {
    this.selected = item;
    this.shown = [];
    this.revisions = [];
    this.form = item
      ? {
          code: item.code,
          labels: { ...Object.fromEntries(LANGUAGES.map((l) => [l, ''])), ...item.labels },
          parent: item.parent ?? '',
          active: item.active,
          reason: '',
          definition: item.definition ? definitionFormFrom(item.definition) : emptyDefinition(),
        }
      : { ...empty(), parent: this.kind === 'breed' ? (this.species[0]?.code ?? '') : '' };
    if (item) {
      const { data } = await this.api.GET('/v1/reference-data/{kind}/{code}/revisions', { params: { path: { kind: this.kind, code: item.code } } });
      this.revisions = [...(data?.items ?? [])].reverse();
    }
  }

  private kindLabel(k: ReferenceKind) {
    switch (k) {
      case 'species':
        return msg('Species', { id: 'reference.species' });
      case 'breed':
        return msg('Breeds', { id: 'reference.breeds' });
      case 'sex':
        return msg('Sexes', { id: 'reference.sexes' });
      case 'price-field':
        return msg('Price fields', { id: 'reference.priceFields' });
    }
  }

  private appliesToLabel(a: DefinitionForm['appliesTo']) {
    return a === 'animal' ? msg('The animal', { id: 'priceField.animal' }) : msg('The policy', { id: 'priceField.policy' });
  }

  private typeLabel(t: DefinitionForm['type']) {
    switch (t) {
      case 'boolean':
        return msg('Yes or no', { id: 'priceField.boolean' });
      case 'integer':
        return msg('Whole number', { id: 'priceField.integer' });
      case 'code':
        return msg('One of a list', { id: 'priceField.code' });
    }
  }

  private columns(): Column<Item>[] {
    return [
      { key: 'code', header: msg('Code', { id: 'reference.code' }), value: (i) => html`<span class="pv-mono">${i.code}</span>`, sortable: true },
      { key: 'sv', header: msg('Swedish', { id: 'reference.sv' }), value: (i) => i.labels.sv ?? '–' },
      { key: 'en', header: msg('English', { id: 'reference.en' }), value: (i) => i.labels.en ?? '–' },
      ...(this.kind === 'breed' ? [{ key: 'parent', header: msg('Species', { id: 'reference.species' }), value: (i: Item) => i.parent ?? '–' }] : []),
      ...(this.kind === 'price-field'
        ? [
            { key: 'appliesTo', header: msg('About', { id: 'priceField.appliesTo' }), value: (i: Item) => (i.definition ? this.appliesToLabel(i.definition.appliesTo) : '–') },
            { key: 'type', header: msg('Type', { id: 'priceField.type' }), value: (i: Item) => (i.definition ? this.typeLabel(i.definition.type) : '–') },
          ]
        : []),
      {
        key: 'active',
        header: msg('Offered', { id: 'reference.active' }),
        value: (i) => (i.active ? msg('Yes', { id: 'common.yes' }) : html`<span class="pv-badge pv-badge--pending">${msg('No', { id: 'common.no' })}</span>`),
      },
      { key: 'revision', header: msg('Revision', { id: 'reference.revision' }), value: (i) => i.revision, align: 'end' },
    ];
  }

  private async save(e: Event) {
    e.preventDefault();
    const isNew = !this.selected;
    this.shown = referenceProblems(this.kind, this.form, isNew, this.selected?.definition);
    if (this.shown.length) return;
    const code = (isNew ? this.form.code : this.selected!.code).trim();
    this.busy = true;
    const { ok, notice } = await act(
      () =>
        this.api.PUT('/v1/reference-data/{kind}/{code}', {
          params: { path: { kind: this.kind, code } },
          body: referenceBody(this.kind, this.form, this.selected?.revision),
        }),
      () => ({ variant: 'success', text: isNew ? msg('The code is added.', { id: 'reference.added' }) : msg('Saved as a new revision.', { id: 'reference.saved' }) }),
    );
    this.busy = false;
    this.notice = notice;
    if (ok) {
      if (this.kind === 'price-field') forgetPriceFields();
      await this.load();
      await this.select(this.items.find((i) => i.code === code) ?? null);
    }
  }

  private problemText(p: ReferenceProblem) {
    switch (p) {
      case 'code':
        return msg('A code is small letters, digits and dashes, e.g. dog-labrador-retriever.', { id: 'reference.codeProblem' });
      case 'labels':
        return msg('Give at least one label.', { id: 'reference.labelsProblem' });
      case 'parent':
        return msg('Choose the species of the breed.', { id: 'reference.parentProblem' });
      case 'reason':
        return msg('Give a reason for the change.', { id: 'settings.needReason' });
      case 'definition':
        return msg('Check the field: a list needs codes, one per line as code; Swedish; English, and a code is never removed. A range is whole numbers, the lowest first.', { id: 'priceField.problem' });
    }
  }

  /** A price field's definition: where it applies and its type are chosen once. */
  private definitionFields(isNew: boolean, writable: boolean) {
    const d = this.form.definition ?? emptyDefinition();
    const set = (patch: Partial<DefinitionForm>) => (this.form = { ...this.form, definition: { ...d, ...patch } });
    return html`${isNew
        ? html`<wa-select label=${msg('About', { id: 'priceField.appliesTo' })} value=${d.appliesTo} @change=${(e: Event) => set({ appliesTo: value(e) as DefinitionForm['appliesTo'] })}>
              ${(['animal', 'policy'] as const).map((a) => html`<wa-option value=${a}>${this.appliesToLabel(a)}</wa-option>`)}
            </wa-select>
            <wa-select label=${msg('Type', { id: 'priceField.type' })} value=${d.type} @change=${(e: Event) => set({ type: value(e) as DefinitionForm['type'] })}>
              ${(['boolean', 'integer', 'code'] as const).map((t) => html`<wa-option value=${t}>${this.typeLabel(t)}</wa-option>`)}
            </wa-select>`
        : html`<p>${this.appliesToLabel(d.appliesTo)} · ${this.typeLabel(d.type)}</p>`}
      ${d.type === 'code'
        ? html`<wa-textarea
            label=${msg('Codes', { id: 'priceField.codes' })}
            hint=${msg('One per line: code; Swedish label; English label. Add ; inactive to stop offering one.', { id: 'priceField.codesHint' })}
            rows="4"
            .value=${d.codes}
            ?disabled=${!writable}
            @input=${(e: Event) => set({ codes: value(e) })}
          ></wa-textarea>`
        : nothing}
      ${d.type === 'integer'
        ? html`<wa-input label=${msg('Lowest (optional)', { id: 'priceField.min' })} inputmode="numeric" .value=${d.min} ?disabled=${!writable} @input=${(e: Event) => set({ min: value(e) })}></wa-input>
            <wa-input label=${msg('Highest (optional)', { id: 'priceField.max' })} inputmode="numeric" .value=${d.max} ?disabled=${!writable} @input=${(e: Event) => set({ max: value(e) })}></wa-input>`
        : nothing}
      ${d.appliesTo === 'animal'
        ? html`<wa-input
            label=${msg('Species (optional)', { id: 'priceField.species' })}
            hint=${msg('Codes separated by commas, e.g. horse. Empty: every species.', { id: 'priceField.speciesHint' })}
            .value=${d.species}
            ?disabled=${!writable}
            @input=${(e: Event) => set({ species: value(e) })}
          ></wa-input>`
        : nothing}`;
  }

  private formCard() {
    const f = this.form;
    const set = (patch: Partial<ReferenceForm>) => (this.form = { ...this.form, ...patch });
    const writable = !!this.me?.permissions.includes('catalog:write');
    const isNew = !this.selected;
    if (isNew && !writable) return nothing;
    const lang = getLocale();
    return html`<section class="pv-card" aria-labelledby="ref">
      <div class="pv-card__head">
        <h2 class="pv-card__title" id="ref">${isNew ? msg('New code', { id: 'reference.new' }) : this.selected!.code}</h2>
        ${!isNew ? html`<span class="pv-card__meta">${msg('Revision', { id: 'reference.revision' })} ${this.selected!.revision}</span>` : nothing}
      </div>
      <form class="pv-card__body" @submit=${(e: Event) => this.save(e)} novalidate>
        ${isNew
          ? html`${this.kind === 'breed'
                ? html`<wa-select label=${msg('Species', { id: 'reference.species' })} value=${f.parent} @change=${(e: Event) => set({ parent: value(e) })}>
                    ${this.species.filter((s) => s.active).map((s) => html`<wa-option value=${s.code}>${s.label}</wa-option>`)}
                  </wa-select>`
                : nothing}
              <wa-input
                label=${msg('Code', { id: 'reference.code' })}
                hint=${msg('Never changes. Suggested from the English label.', { id: 'reference.codeHint' })}
                .value=${f.code}
                @input=${(e: Event) => set({ code: value(e) })}
              ></wa-input>`
          : html`<p>${msg('A code never changes. A change is a new revision; data already stored keeps its code.', { id: 'reference.how' })}</p>`}
        ${this.kind === 'price-field' ? this.definitionFields(isNew, writable) : nothing}
        ${Object.keys(f.labels).map(
          (l) => html`<wa-input
            label=${`${msg('Label', { id: 'reference.label' })} (${l})`}
            .value=${f.labels[l] ?? ''}
            ?disabled=${!writable}
            @input=${(e: Event) => {
              const labels = { ...this.form.labels, [l]: value(e) };
              set(isNew && l === 'en' && (!f.code || f.code === suggestCode(this.kind, f.labels.en ?? '', f.parent)) ? { labels, code: suggestCode(this.kind, value(e), f.parent) } : { labels });
            }}
          ></wa-input>`,
        )}
        <wa-checkbox .checked=${f.active} ?disabled=${!writable} @change=${(e: Event) => set({ active: (e.target as HTMLInputElement).checked })}
          >${msg('Offered for new data', { id: 'reference.offered' })}</wa-checkbox
        >
        ${!isNew && writable
          ? html`<wa-textarea label=${msg('Reason for the change', { id: 'settings.reason' })} rows="2" .value=${f.reason} @input=${(e: Event) => set({ reason: value(e) })}></wa-textarea>`
          : nothing}
        ${this.shown.length ? html`<wa-callout variant="danger" role="alert">${this.shown.map((p) => html`<div>${this.problemText(p)}</div>`)}</wa-callout>` : nothing}
        ${writable
          ? html`<wa-button type="submit" variant="brand" ?loading=${this.busy}>${isNew ? msg('Add the code', { id: 'reference.add' }) : msg('Save a new version', { id: 'settings.save' })}</wa-button>`
          : nothing}
        ${!isNew && this.revisions.length
          ? html`<dl class="pv-dl">
              ${this.revisions.map(
                (r) =>
                  html`<div class="pv-dl__row">
                    <dt>${msg('Revision', { id: 'reference.revision' })} ${r.revision}</dt>
                    <dd>${r.reason ?? '–'} · ${r.changedBy}, ${formatDateTime(r.changedAt, lang)}</dd>
                  </div>`,
              )}
            </dl>`
          : nothing}
        ${!isNew ? html`<wa-button appearance="plain" @click=${() => this.select(null)}>${msg('New code', { id: 'reference.new' })}</wa-button>` : nothing}
      </form>
    </section>`;
  }

  render() {
    return html`
      <h2>${msg('Species and breeds', { id: 'nav.reference' })}</h2>
      ${this.kind === 'price-field'
        ? html`<p>${msg('The insurer’s own facts about an animal or a policy that a tariff or price terms may read, as animal.field.<code> or policy.field.<code>. Never about the policyholder as a person.', { id: 'priceField.how' })}</p>`
        : nothing}
      <wa-tab-group @wa-tab-show=${(e: CustomEvent<{ name: string }>) => this.show(e.detail.name as ReferenceKind)}>
        ${REFERENCE_KINDS.map((k) => html`<wa-tab panel=${k} ?active=${k === this.kind}>${this.kindLabel(k)}</wa-tab>`)}
      </wa-tab-group>
      ${this.notice ? html`<wa-callout variant=${this.notice.variant} role=${this.notice.variant === 'success' ? 'status' : 'alert'}>${this.notice.text}</wa-callout>` : nothing}
      <div class="cols">
        <div class="list">
          <pv-data-grid
            .columns=${this.columns()}
            .rows=${this.items}
            ?loading=${this.loading}
            label=${this.kindLabel(this.kind)}
            empty-text=${msg('Nothing to show.', { id: 'common.empty' })}
            @pv-row-activate=${(e: CustomEvent<{ row: Item }>) => this.select(e.detail.row)}
          ></pv-data-grid>
        </div>
        <div class="side">${this.formCard()}</div>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'pv-reference-data': ReferenceView;
  }
}
