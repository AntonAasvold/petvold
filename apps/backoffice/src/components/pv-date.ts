/**
 * <pv-date>: a date field with a calendar, Vaadin's date picker in Petvold's
 * look (docs/teknik/designsystem.md#datum). Takes and gives ISO dates
 * (2026-12-01) like <wa-input type="date">, and fires `change` from itself with
 * `value` set, so it can replace one without other changes.
 */
import { LitElement, css, html } from 'lit';
import { customElement, property, query } from 'lit/decorators.js';
import { msg, updateWhenLocaleChanges } from '@lit/localize';
import './pv-date-styles.ts';
import '@vaadin/date-picker/vaadin-date-picker.js';
import type { DatePicker } from '@vaadin/date-picker';
import { getLocale } from '../i18n.ts';
import { pickerI18n } from '../date-logic.ts';

@customElement('pv-date')
export class PvDate extends LitElement {
  @property() label = '';
  /** The day, YYYY-MM-DD, or '' for none. */
  @property() value = '';
  @property() min = '';
  @property() max = '';
  @property() hint = '';
  @property({ type: Boolean }) required = false;
  @property({ type: Boolean }) disabled = false;
  @query('vaadin-date-picker') private picker!: DatePicker;

  constructor() {
    super();
    updateWhenLocaleChanges(this);
  }

  /** Whether the field holds a day it accepts, as an input's checkValidity. */
  checkValidity(): boolean {
    return this.picker?.checkValidity() ?? true;
  }

  focus(options?: FocusOptions) {
    this.picker?.focus(options);
  }

  // Vaadin's variables mapped to Web Awesome's form controls, which the Petvold
  // theme sets from the tokens: the field looks like <wa-input>.
  static styles = css`
    :host {
      display: block;
      --vaadin-text-color: var(--ink);
      --vaadin-text-color-secondary: var(--text-muted);
      --vaadin-text-color-disabled: var(--disabled-text);
      --vaadin-background-color: var(--paper);
      --vaadin-background-container: var(--surface-muted);
      --vaadin-border-color: var(--line-control);
      --vaadin-border-color-secondary: var(--line);
      --vaadin-focus-ring-color: var(--focus);
      --vaadin-focus-ring-width: var(--border-strong);
      --vaadin-radius-s: var(--radius-sm);
      --vaadin-radius-m: var(--radius-md);

      --vaadin-input-field-background: var(--wa-form-control-background-color);
      --vaadin-input-field-border-color: var(--wa-form-control-border-color);
      --vaadin-input-field-border-width: var(--wa-form-control-border-width);
      --vaadin-input-field-border-radius: var(--wa-form-control-border-radius);
      --vaadin-input-field-padding: 0 var(--wa-form-control-padding-inline);
      --vaadin-input-field-value-color: var(--wa-form-control-value-color);
      --vaadin-input-field-value-font-size: var(--wa-font-size-m);
      --vaadin-input-field-value-font-weight: var(--wa-form-control-value-font-weight);
      --vaadin-input-field-label-color: var(--wa-form-control-label-color);
      --vaadin-input-field-label-font-size: var(--wa-font-size-m);
      --vaadin-input-field-label-font-weight: var(--wa-form-control-label-font-weight);
      --vaadin-input-field-helper-color: var(--wa-form-control-hint-color);
      --vaadin-input-field-helper-font-size: var(--wa-font-size-s);
      --vaadin-input-field-error-color: var(--ink);
      --vaadin-input-field-error-font-weight: 600;
      --vaadin-input-field-required-indicator: var(--wa-form-control-required-content);
      --vaadin-input-field-required-indicator-color: var(--ink);
      --vaadin-input-field-disabled-background: var(--disabled-bg);
      --vaadin-input-field-disabled-text-color: var(--disabled-text);
      --vaadin-input-field-placeholder-color: var(--wa-form-control-placeholder-color);
      --vaadin-input-field-button-text-color: var(--ink);

      --vaadin-overlay-background: var(--paper);
      --vaadin-overlay-text-color: var(--ink);
      --vaadin-overlay-border-color: var(--ink);
      --vaadin-overlay-border-width: var(--border-hairline);
      --vaadin-overlay-border-radius: var(--radius-md);
      --vaadin-overlay-shadow: none;

      --vaadin-date-picker-date-selected-background: var(--ink);
      --vaadin-date-picker-date-selected-color: var(--paper);
      --vaadin-date-picker-date-today-color: var(--ink);
      --vaadin-date-picker-date-disabled-color: var(--disabled-text);
      --vaadin-date-picker-date-border-radius: var(--radius-sm);
      --vaadin-date-picker-weekday-color: var(--text-muted);
      --vaadin-date-picker-week-number-color: var(--text-muted);
      --vaadin-date-picker-month-header-color: var(--ink);
      --vaadin-date-picker-year-scroller-background: var(--surface-muted);
      --vaadin-date-picker-year-scroller-border-color: var(--line);
      --vaadin-date-picker-year-scroller-current-year-color: var(--ink);

      --vaadin-button-background: var(--paper);
      --vaadin-button-text-color: var(--ink);
      --vaadin-button-border-color: var(--ink);
      --vaadin-button-border-width: var(--border-hairline);
      --vaadin-button-border-radius: var(--radius-md);
      --vaadin-button-font-weight: 600;
      --vaadin-button-font-family: var(--font-sans);
    }
    vaadin-date-picker {
      width: 100%;
      font-family: var(--font-sans);
      --vaadin-field-default-width: 100%;
    }
    vaadin-date-picker::part(input-field) {
      min-height: var(--wa-form-control-height);
    }
    vaadin-date-picker::part(label) {
      line-height: var(--wa-form-control-label-line-height);
      margin-bottom: 0.5em;
    }
    /* An invalid field has a strong ink border, as Web Awesome's do in this theme. */
    vaadin-date-picker[invalid]::part(input-field) {
      --vaadin-input-field-border-width: var(--border-strong);
    }
  `;

  render() {
    const i18n = pickerI18n(getLocale(), {
      today: msg('Today', { id: 'date.today' }),
      cancel: msg('Cancel', { id: 'date.cancel' }),
      dialog: msg('Choose a date', { id: 'date.dialog' }),
    });
    return html`<vaadin-date-picker
      .label=${this.label}
      .value=${this.value}
      .min=${this.min || undefined}
      .max=${this.max || undefined}
      .helperText=${this.hint}
      .required=${this.required}
      .disabled=${this.disabled}
      .autoOpenDisabled=${true}
      .i18n=${i18n}
      .errorMessage=${msg('Give a date as YYYY-MM-DD within the allowed days', { id: 'date.invalid' })}
      placeholder=${msg('YYYY-MM-DD', { id: 'date.placeholder' })}
      @change=${this.changed}
    ></vaadin-date-picker>`;
  }

  private changed(e: Event) {
    e.stopPropagation();
    this.value = (e.target as DatePicker).value;
    this.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'pv-date': PvDate;
  }
}
