/**
 * <pv-tariff-v2-content> and <pv-price-terms-v2-content>: a tariff.v2 and
 * price-terms.v2 as forms (ADR 0045). A factor's fact is chosen from the
 * catalog, its table is one row per value, and a condition is rows of fact,
 * operator and value. Like the other content forms, each starts from the
 * content it is given and hands back new content with result().
 */
import { LitElement, css, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { msg, updateWhenLocaleChanges } from '@lit/localize';
import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/input/input.js';
import '@awesome.me/webawesome/dist/components/select/select.js';
import '@awesome.me/webawesome/dist/components/option/option.js';
import '@awesome.me/webawesome/dist/components/textarea/textarea.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import type { Api } from '../api/client.ts';
import { labelLanguages } from '../product-form.ts';
import {
  CONDITION_OPS,
  DERIVED,
  emptyConditionRow,
  emptyDerived,
  emptyFactor,
  emptyRule,
  factChoices,
  moved,
  priceTermsV2ContentFrom,
  priceTermsV2FormFrom,
  priceTermsV2FormProblems,
  tariffV2ContentFrom,
  tariffV2FormFrom,
  tariffV2FormProblems,
  type ConditionForm,
  type ConditionOp,
  type DerivedForm,
  type FactTypes,
  type FactorForm,
  type PriceTermsV2Form,
  type RuleForm,
  type TariffV2Form,
} from '../pricing-v2-form.ts';
import { loadPriceFacts, type PriceFactItem } from '../reference.ts';
import { contentStyles, table, value, type ContentResult } from './content-forms.ts';
import './pv-date.ts';

const styles = [
  contentStyles,
  css`
    .item {
      display: grid;
      gap: var(--space-3);
      padding: var(--space-4);
      border: var(--border-hairline) solid var(--line);
    }
    .item-head {
      display: flex;
      align-items: center;
      gap: var(--space-2);
    }
    .item-head strong {
      flex: 1;
      font: 600 14px/1.4 var(--font-mono);
    }
    .condition {
      display: grid;
      gap: var(--space-2);
      padding-left: var(--space-4);
      border-left: var(--border-hairline) dashed var(--line);
    }
    .condition .row > wa-select.op {
      flex: 0 1 9rem;
    }
  `,
];

const opLabel = (op: ConditionOp): string => {
  switch (op) {
    case 'eq':
      return msg('is', { id: 'price.op.eq' });
    case 'ne':
      return msg('is not', { id: 'price.op.ne' });
    case 'in':
      return msg('is one of', { id: 'price.op.in' });
    case 'gte':
      return msg('is at least', { id: 'price.op.gte' });
    case 'lt':
      return msg('is below', { id: 'price.op.lt' });
    case 'between':
      return msg('is between', { id: 'price.op.between' });
  }
};

/** The catalog as fact key -> type. */
const typesOf = (facts: readonly PriceFactItem[]): FactTypes => Object.fromEntries(facts.map((f) => [f.key, f.type]));

/** A fact select: the choices, and the current fact even when the catalog does not have it. */
function factSelect(label: string, current: string, choices: readonly string[], facts: readonly PriceFactItem[], on: (v: string) => void, optional = false) {
  const keys = [...new Set([...choices, ...(current ? [current] : [])])];
  const text = (key: string) => {
    const l = facts.find((f) => f.key === key)?.label;
    return l ? `${l} (${key})` : key;
  };
  return html`<wa-select label=${label} value=${current} @change=${(e: Event) => on(value(e))}>
    ${optional ? html`<wa-option value="">–</wa-option>` : nothing}
    ${keys.map((k) => html`<wa-option value=${k}>${text(k)}</wa-option>`)}
  </wa-select>`;
}

/** The buttons that move an item and remove it. */
function itemButtons(name: string, i: number, count: number, move: (by: -1 | 1) => void, remove: () => void) {
  const up = `${msg('Move up', { id: 'price.moveUp' })}: ${name}`;
  const down = `${msg('Move down', { id: 'price.moveDown' })}: ${name}`;
  const del = `${msg('Remove', { id: 'price.remove' })}: ${name}`;
  return html`
    <wa-button appearance="plain" size="small" label=${up} ?disabled=${i === 0} @click=${() => move(-1)}><wa-icon name="arrow-up" label=${up}></wa-icon></wa-button>
    <wa-button appearance="plain" size="small" label=${down} ?disabled=${i === count - 1} @click=${() => move(1)}><wa-icon name="arrow-down" label=${down}></wa-icon></wa-button>
    <wa-button appearance="plain" size="small" label=${del} @click=${remove}><wa-icon name="trash" label=${del}></wa-icon></wa-button>
  `;
}

/** A condition as rows of fact, operator and value, with all or any; a deeper one is kept and shown as kept. */
function conditionEditor(c: ConditionForm, choices: readonly string[], facts: readonly PriceFactItem[], on: (c: ConditionForm) => void) {
  if (c.kept !== undefined && !c.rows.length) {
    return html`<div class="condition">
      <p class="pv-note">${msg('The condition has more levels than the form shows. Edit it as JSON, or remove it here.', { id: 'price.keptCondition' })}</p>
      <div class="row"><wa-button size="small" appearance="outlined" @click=${() => on({ join: 'all', rows: [] })}>${msg('Remove the condition', { id: 'price.removeCondition' })}</wa-button></div>
    </div>`;
  }
  const setRow = (i: number, patch: Partial<ConditionForm['rows'][number]>) => on({ ...c, rows: c.rows.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  return html`<div class="condition" role="group" aria-label=${msg('Condition', { id: 'price.condition' })}>
    ${c.rows.length > 1
      ? html`<div class="row">
          <wa-select label=${msg('Applies when', { id: 'price.join' })} value=${c.join} @change=${(e: Event) => on({ ...c, join: value(e) as 'all' | 'any' })}>
            <wa-option value="all">${msg('all of these hold', { id: 'price.join.all' })}</wa-option>
            <wa-option value="any">${msg('any of these holds', { id: 'price.join.any' })}</wa-option>
          </wa-select>
        </div>`
      : c.rows.length
        ? html`<p class="pv-note">${msg('Applies only when this holds:', { id: 'price.onlyWhen' })}</p>`
        : nothing}
    ${c.rows.map((r, i) => {
      const del = `${msg('Remove the condition', { id: 'price.removeCondition' })} ${i + 1}`;
      return html`<div class="row end">
        ${factSelect(msg('Fact', { id: 'price.fact' }), r.fact, choices, facts, (fact) => setRow(i, { fact }))}
        <wa-select class="op" label=${msg('Operator', { id: 'price.op' })} value=${r.op} @change=${(e: Event) => setRow(i, { op: value(e) as ConditionOp })}>
          ${CONDITION_OPS.map((op) => html`<wa-option value=${op}>${opLabel(op)}</wa-option>`)}
        </wa-select>
        <wa-input
          class="mono"
          label=${msg('Value', { id: 'price.value' })}
          hint=${r.op === 'in' ? msg('Separated by commas', { id: 'price.valuesHint' }) : r.op === 'between' ? msg('Two, separated by a comma; both are included', { id: 'price.betweenHint' }) : ''}
          .value=${r.value}
          @input=${(e: Event) => setRow(i, { value: value(e) })}
        ></wa-input>
        <wa-button appearance="plain" label=${del} @click=${() => on({ ...c, rows: c.rows.filter((_, j) => j !== i) })}><wa-icon name="trash" label=${del}></wa-icon></wa-button>
      </div>`;
    })}
    <div class="row">
      <wa-button size="small" appearance="outlined" @click=${() => on({ ...c, rows: [...c.rows, emptyConditionRow()] })}
        ><wa-icon slot="start" name="plus"></wa-icon>${msg('Add a condition', { id: 'price.addCondition' })}</wa-button
      >
    </div>
  </div>`;
}

function labelInputs(labels: Record<string, string>, label: string, on: (l: Record<string, string>) => void) {
  return html`<div class="row">
    ${labelLanguages(labels).map(
      (lang) => html`<wa-input label=${`${label} (${lang})`} .value=${labels[lang] ?? ''} @input=${(e: Event) => on({ ...labels, [lang]: value(e) })}></wa-input>`,
    )}
  </div>`;
}

/** Loads the fact catalog once the element is connected. */
class WithFacts extends LitElement {
  @property({ attribute: false }) api: Api | null = null;
  @state() protected facts: PriceFactItem[] = [];

  connectedCallback(): void {
    super.connectedCallback();
    if (this.api) void loadPriceFacts(this.api).then((f) => (this.facts = f), () => undefined);
  }
}

@customElement('pv-tariff-v2-content')
export class TariffV2ContentForm extends WithFacts {
  @property({ attribute: false }) content: unknown = {};
  @state() private form: TariffV2Form = tariffV2FormFrom({});

  constructor() {
    super();
    updateWhenLocaleChanges(this);
  }

  static styles = styles;

  protected willUpdate(changed: Map<string, unknown>): void {
    if (changed.has('content')) this.form = tariffV2FormFrom((this.content ?? {}) as Record<string, unknown>);
  }

  result(): ContentResult {
    const types = typesOf(this.facts);
    const problems = tariffV2FormProblems(this.form, types);
    return { problems, content: problems.length ? null : tariffV2ContentFrom(this.form, types, (this.content ?? {}) as Record<string, unknown>) };
  }

  private set(patch: Partial<TariffV2Form>) {
    this.form = { ...this.form, ...patch };
  }

  private setFactor(i: number, patch: Partial<FactorForm>) {
    this.set({ factors: this.form.factors.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  }

  private setDerived(i: number, patch: Partial<DerivedForm>) {
    this.set({ derived: this.form.derived.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  }

  private derived(d: DerivedForm, i: number) {
    const f = this.form;
    const name = d.code || `${msg('Grouping', { id: 'tariff2.grouping' })} ${i + 1}`;
    const choices = factChoices(
      this.facts.map((x) => x.key),
      f.derived.slice(0, i),
    );
    return html`<div class="item" role="group" aria-label=${name}>
      <div class="item-head">
        <strong>${DERIVED}${d.code || '…'}</strong>
        ${itemButtons(name, i, f.derived.length, (by) => this.set({ derived: moved(f.derived, i, by) }), () => this.set({ derived: f.derived.filter((_, j) => j !== i) }))}
      </div>
      <div class="row">
        <wa-input class="mono" label=${msg('Code', { id: 'tariff2.code' })} .value=${d.code} @input=${(e: Event) => this.setDerived(i, { code: value(e) })}></wa-input>
        <wa-select label=${msg('Kind', { id: 'tariff2.kind' })} value=${d.kind} @change=${(e: Event) => this.setDerived(i, { kind: value(e) as DerivedForm['kind'] })}>
          <wa-option value="map">${msg('A code per value', { id: 'tariff2.kind.map' })}</wa-option>
          <wa-option value="bands">${msg('Bands of a whole number', { id: 'tariff2.kind.bands' })}</wa-option>
        </wa-select>
        ${factSelect(msg('Fact', { id: 'price.fact' }), d.fact, choices, this.facts, (fact) => this.setDerived(i, { fact }))}
        ${d.kind === 'map'
          ? html`<wa-input class="mono" label=${msg('Code of other values', { id: 'tariff2.derivedDefault' })} .value=${d.default} @input=${(e: Event) => this.setDerived(i, { default: value(e) })}></wa-input>`
          : nothing}
      </div>
      ${table(
        msg('Table', { id: 'tariff2.table' }),
        d.kind === 'map'
          ? msg('One per line: value = code, e.g. dog-bulldog = high', { id: 'tariff2.derivedMapHint' })
          : msg('One per line: from = code, e.g. 7 = senior. The highest from not above the value applies.', { id: 'tariff2.derivedBandsHint' }),
        d.table,
        3,
        (v) => this.setDerived(i, { table: v }),
      )}
    </div>`;
  }

  private factor(x: FactorForm, i: number) {
    const f = this.form;
    const name = x.code || `${msg('Factor', { id: 'tariff2.factor' })} ${i + 1}`;
    const choices = factChoices(
      this.facts.map((y) => y.key),
      f.derived,
    );
    const hint =
      x.kind === 'bands'
        ? msg('One per line: from = factor, e.g. 7 = 1.3. The highest from not above the value applies.', { id: 'tariff2.bandsHint' })
        : x.kind === 'grid'
          ? msg('One per line: first value; second value; factor, e.g. young; high; 1.2', { id: 'tariff2.gridHint' })
          : msg('One per line: value = factor, e.g. true = 0.95. Yes and no are true and false.', { id: 'tariff2.mapHint' });
    return html`<div class="item" role="group" aria-label=${name}>
      <div class="item-head">
        <strong>${i + 1}. ${x.code || '…'}</strong>
        ${itemButtons(name, i, f.factors.length, (by) => this.set({ factors: moved(f.factors, i, by) }), () => this.set({ factors: f.factors.filter((_, j) => j !== i) }))}
      </div>
      <div class="row">
        <wa-input class="mono" label=${msg('Code', { id: 'tariff2.code' })} .value=${x.code} @input=${(e: Event) => this.setFactor(i, { code: value(e) })}></wa-input>
        <wa-select label=${msg('Kind', { id: 'tariff2.kind' })} value=${x.kind} @change=${(e: Event) => this.setFactor(i, { kind: value(e) as FactorForm['kind'] })}>
          <wa-option value="map">${msg('A factor per value', { id: 'tariff2.kind.mapFactor' })}</wa-option>
          <wa-option value="bands">${msg('Bands of a whole number', { id: 'tariff2.kind.bands' })}</wa-option>
          <wa-option value="grid">${msg('A table over two facts', { id: 'tariff2.kind.grid' })}</wa-option>
        </wa-select>
        <wa-input
          label=${msg('Factor of other values (optional)', { id: 'tariff2.default' })}
          hint=${msg('Empty: a value not in the table cannot be priced.', { id: 'tariff2.defaultHint' })}
          inputmode="decimal"
          .value=${x.default}
          @input=${(e: Event) => this.setFactor(i, { default: value(e) })}
        ></wa-input>
      </div>
      <div class="row">
        ${factSelect(x.kind === 'grid' ? msg('First fact', { id: 'tariff2.fact1' }) : msg('Fact', { id: 'price.fact' }), x.fact, choices, this.facts, (fact) => this.setFactor(i, { fact }))}
        ${x.kind === 'grid' ? factSelect(msg('Second fact', { id: 'tariff2.fact2' }), x.fact2, choices, this.facts, (fact2) => this.setFactor(i, { fact2 })) : nothing}
      </div>
      ${table(msg('Table', { id: 'tariff2.table' }), hint, x.table, 4, (v) => this.setFactor(i, { table: v }))}
      ${labelInputs(x.labels, msg('Name in the explanation', { id: 'tariff2.label' }), (labels) => this.setFactor(i, { labels }))}
      ${conditionEditor(x.when, choices, this.facts, (when) => this.setFactor(i, { when }))}
    </div>`;
  }

  render() {
    const f = this.form;
    const catalog = this.facts.map((x) => x.key);
    const baseChoices = factChoices(catalog, f.derived);
    return html`
      <fieldset>
        <legend>${msg('Tariff', { id: 'tariff.legend' })}</legend>
        <p class="pv-note">
          ${msg('The price is the base premium times each factor that applies, in the order of the list, at least the minimum, rounded to the nearest step.', { id: 'tariff2.how' })}
        </p>
        <div class="row">
          <wa-input label=${msg('Market', { id: 'claim.market' })} .value=${f.market} @input=${(e: Event) => this.set({ market: value(e).toUpperCase() })}></wa-input>
          <wa-input label=${msg('Currency', { id: 'product.currency' })} .value=${f.currency} @input=${(e: Event) => this.set({ currency: value(e).toUpperCase() })}></wa-input>
          <wa-input label=${msg('Lowest premium a year', { id: 'tariff.minimum' })} inputmode="decimal" .value=${f.minimumAnnual} @input=${(e: Event) => this.set({ minimumAnnual: value(e) })}></wa-input>
          <wa-input
            label=${msg('Round to', { id: 'tariff.roundTo' })}
            hint=${msg('e.g. 1: whole kronor', { id: 'tariff.roundToHint' })}
            inputmode="decimal"
            .value=${f.roundTo}
            @input=${(e: Event) => this.set({ roundTo: value(e) })}
          ></wa-input>
        </div>
        <div class="row">
          ${factSelect(msg('Base premium by', { id: 'tariff2.baseFact1' }), f.baseFacts[0] ?? '', baseChoices, this.facts, (v) => this.set({ baseFacts: [v, f.baseFacts[1] ?? ''] }))}
          ${factSelect(msg('and by (optional)', { id: 'tariff2.baseFact2' }), f.baseFacts[1] ?? '', baseChoices, this.facts, (v) => this.set({ baseFacts: [f.baseFacts[0] ?? '', v] }), true)}
        </div>
        ${table(
          msg('Base premiums a year', { id: 'tariff.base' }),
          msg('One per line: the values in the order of the facts, then the premium, e.g. dog; 60000; 3000. Amounts in kronor.', { id: 'tariff2.baseHint' }),
          f.baseRows,
          4,
          (v) => this.set({ baseRows: v }),
        )}
        ${table(
          msg('Life cover', { id: 'policy.life' }),
          msg('One per line: species; from age in years; per cent of the life sum a year, e.g. dog; 0; 3. Empty: the tariff does not price life cover.', { id: 'tariff.lifeRatesHint' }),
          f.lifeRates,
          3,
          (v) => this.set({ lifeRates: v }),
        )}
      </fieldset>
      <fieldset>
        <legend>${msg('Zones', { id: 'tariff.zones' })}</legend>
        ${table(
          msg('Zones', { id: 'tariff.zones' }),
          msg('One per line: postal code prefix = zone, e.g. 411 = centre. The longest match applies.', { id: 'tariff.zonesHint' }),
          f.zones,
          4,
          (v) => this.set({ zones: v }),
        )}
        <div class="row">
          <wa-input label=${msg('Zone of other postal codes', { id: 'tariff.defaultZone' })} .value=${f.defaultZone} @input=${(e: Event) => this.set({ defaultZone: value(e) })}></wa-input>
        </div>
        <p class="pv-note">${msg('A factor on the fact holder.zone gives each zone its factor.', { id: 'tariff2.zonesNote' })}</p>
      </fieldset>
      <fieldset>
        <legend>${msg('Groupings', { id: 'tariff2.groupings' })}</legend>
        <p class="pv-note">${msg('A grouping makes codes of a fact, e.g. breeds into risk groups, which factors then read as derived.<code>.', { id: 'tariff2.groupingsHow' })}</p>
        ${f.derived.map((d, i) => this.derived(d, i))}
        <div class="row">
          <wa-button appearance="outlined" @click=${() => this.set({ derived: [...f.derived, emptyDerived()] })}
            ><wa-icon slot="start" name="plus"></wa-icon>${msg('Add a grouping', { id: 'tariff2.addGrouping' })}</wa-button
          >
        </div>
      </fieldset>
      <fieldset>
        <legend>${msg('Factors', { id: 'tariff2.factors' })}</legend>
        <p class="pv-note">${msg('A factor of 1 is no change, 1.15 is 15 % more and 0.9 is 10 % less.', { id: 'tariff.factorHint' })}</p>
        ${f.factors.map((x, i) => this.factor(x, i))}
        <div class="row">
          <wa-button appearance="outlined" @click=${() => this.set({ factors: [...f.factors, emptyFactor()] })}
            ><wa-icon slot="start" name="plus"></wa-icon>${msg('Add a factor', { id: 'tariff2.addFactor' })}</wa-button
          >
        </div>
      </fieldset>
    `;
  }
}

@customElement('pv-price-terms-v2-content')
export class PriceTermsV2ContentForm extends WithFacts {
  @property({ attribute: false }) content: unknown = {};
  @state() private form: PriceTermsV2Form = priceTermsV2FormFrom({});

  constructor() {
    super();
    updateWhenLocaleChanges(this);
  }

  static styles = styles;

  protected willUpdate(changed: Map<string, unknown>): void {
    if (changed.has('content')) this.form = priceTermsV2FormFrom((this.content ?? {}) as Record<string, unknown>);
  }

  result(): ContentResult {
    const types = typesOf(this.facts);
    const problems = priceTermsV2FormProblems(this.form, types);
    return { problems, content: problems.length ? null : priceTermsV2ContentFrom(this.form, types, (this.content ?? {}) as Record<string, unknown>) };
  }

  private set(patch: Partial<PriceTermsV2Form>) {
    this.form = { ...this.form, ...patch };
  }

  private setRule(i: number, patch: Partial<RuleForm>) {
    this.set({ rules: this.form.rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  }

  private rule(r: RuleForm, i: number) {
    const f = this.form;
    const name = r.code || `${msg('Rule', { id: 'uwform.rule' })} ${i + 1}`;
    const choices = this.facts.map((x) => x.key);
    return html`<div class="item" role="group" aria-label=${name}>
      <div class="item-head">
        <strong>${i + 1}. ${r.code || '…'}</strong>
        ${itemButtons(name, i, f.rules.length, (by) => this.set({ rules: moved(f.rules, i, by) }), () => this.set({ rules: f.rules.filter((_, j) => j !== i) }))}
      </div>
      <div class="row">
        <wa-input class="mono" label=${msg('Code', { id: 'tariff2.code' })} .value=${r.code} @input=${(e: Event) => this.setRule(i, { code: value(e) })}></wa-input>
        <wa-select label=${msg('Discount', { id: 'terms2.effect' })} value=${r.effect} @change=${(e: Event) => this.setRule(i, { effect: value(e) as RuleForm['effect'] })}>
          <wa-option value="percent">${msg('Per cent of the base price', { id: 'terms2.percent' })}</wa-option>
          <wa-option value="amount">${msg('An amount a year', { id: 'terms2.amount' })}</wa-option>
        </wa-select>
        <wa-input
          label=${r.effect === 'percent' ? msg('Per cent', { id: 'terms2.percentValue' }) : msg('Kronor a year', { id: 'terms2.amountValue' })}
          inputmode="decimal"
          .value=${r.value}
          @input=${(e: Event) => this.setRule(i, { value: value(e) })}
        ></wa-input>
        <wa-input
          class="mono"
          label=${msg('Exclusive group (optional)', { id: 'terms2.exclusive' })}
          hint=${msg('Of the rules in a group that apply, only the one that gives the most.', { id: 'terms2.exclusiveHint' })}
          .value=${r.exclusive}
          @input=${(e: Event) => this.setRule(i, { exclusive: value(e) })}
        ></wa-input>
      </div>
      <div class="row">
        <pv-date
          label=${msg('For terms from (optional)', { id: 'terms2.validFrom' })}
          .value=${r.validFrom}
          @change=${(e: Event) => this.setRule(i, { validFrom: value(e) })}
        ></pv-date>
        <pv-date label=${msg('For terms before (optional)', { id: 'terms2.validTo' })} .value=${r.validTo} @change=${(e: Event) => this.setRule(i, { validTo: value(e) })}></pv-date>
      </div>
      ${labelInputs(r.labels, msg('Name in the explanation', { id: 'tariff2.label' }), (labels) => this.setRule(i, { labels }))}
      ${conditionEditor(r.when, choices, this.facts, (when) => this.setRule(i, { when }))}
    </div>`;
  }

  render() {
    const f = this.form;
    return html`
      <fieldset>
        <legend>${msg('Price terms', { id: 'terms.legend' })}</legend>
        <p class="pv-note">
          ${msg('Each rule that applies lowers the price. The percentages are added up to the largest discount in all; the amounts come after them.', { id: 'terms2.how' })}
        </p>
        <div class="row">
          <wa-input label=${msg('Market', { id: 'claim.market' })} .value=${f.market} @input=${(e: Event) => this.set({ market: value(e).toUpperCase() })}></wa-input>
          <wa-input label=${msg('Currency', { id: 'product.currency' })} .value=${f.currency} @input=${(e: Event) => this.set({ currency: value(e).toUpperCase() })}></wa-input>
          <wa-input
            label=${msg('Largest discount in all, per cent', { id: 'terms.max' })}
            inputmode="decimal"
            .value=${f.maxTotalDiscount}
            @input=${(e: Event) => this.set({ maxTotalDiscount: value(e) })}
          ></wa-input>
        </div>
      </fieldset>
      <fieldset>
        <legend>${msg('Rules', { id: 'terms2.rules' })}</legend>
        <p class="pv-note">${msg('A campaign is a rule with a condition on sale.campaignCode. A code no rule asks for is refused.', { id: 'terms2.campaignNote' })}</p>
        ${f.rules.map((r, i) => this.rule(r, i))}
        <div class="row">
          <wa-button appearance="outlined" @click=${() => this.set({ rules: [...f.rules, emptyRule()] })}
            ><wa-icon slot="start" name="plus"></wa-icon>${msg('Add a rule', { id: 'uwform.addRule' })}</wa-button
          >
        </div>
      </fieldset>
    `;
  }
}
