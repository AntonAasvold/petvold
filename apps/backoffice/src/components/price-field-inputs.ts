/**
 * The insurer's price fields (ADR 0045) as inputs and as a list to read. Yes
 * or no is a select with an empty choice, since a field may be unknown. A
 * function that renders into the calling view's shadow root.
 */
import { html, nothing } from 'lit';
import { msg } from '@lit/localize';
import '@awesome.me/webawesome/dist/components/input/input.js';
import '@awesome.me/webawesome/dist/components/select/select.js';
import '@awesome.me/webawesome/dist/components/option/option.js';
import { getLocale } from '../i18n.ts';
import type { FieldValue, PriceFieldCode, PriceFieldItem } from '../price-field-logic.ts';

const value = (e: Event) => (e.target as HTMLInputElement).value;
/** A code's label in the user's language, else English, else the first. */
const codeLabel = (c: PriceFieldCode): string => c.labels[getLocale()] ?? c.labels.en ?? Object.values(c.labels)[0] ?? c.code;

/** An input per field; `bad` holds the codes of fields whose text is not a value. */
export function priceFieldInputs(shown: PriceFieldItem[], text: Record<string, string>, set: (code: string, v: string) => void, bad: string[] = []) {
  if (!shown.length) return nothing;
  return html`<div class="row">
    ${shown.map((i) => {
      const d = i.definition!;
      const v = text[i.code] ?? '';
      const label = i.active ? i.label : `${i.label} (${msg('no longer asked for', { id: 'priceField.inactive' })})`;
      if (d.type === 'integer') {
        const range = [d.min, d.max].some((x) => x !== undefined) ? `${d.min ?? '…'}–${d.max ?? '…'}` : '';
        return html`<wa-input
          label=${label}
          inputmode="numeric"
          hint=${range}
          .value=${v}
          aria-invalid=${bad.includes(i.code) ? 'true' : 'false'}
          @input=${(e: Event) => set(i.code, value(e))}
        ></wa-input>`;
      }
      const options =
        d.type === 'boolean'
          ? [
              { code: 'true', label: msg('Yes', { id: 'common.yes' }) },
              { code: 'false', label: msg('No', { id: 'common.no' }) },
            ]
          : (d.codes ?? []).filter((c) => c.active || c.code === v).map((c) => ({ code: c.code, label: codeLabel(c) }));
      return html`<wa-select label=${label} value=${v} with-clear @change=${(e: Event) => set(i.code, value(e))}>
        ${options.map((o) => html`<wa-option value=${o.code}>${o.label}</wa-option>`)}
      </wa-select>`;
    })}
  </div>`;
}

/** A field's value to read: yes or no, the code's label, or the number. */
export function fieldValueText(items: PriceFieldItem[], code: string, v: FieldValue): string {
  if (typeof v === 'boolean') return v ? msg('Yes', { id: 'common.yes' }) : msg('No', { id: 'common.no' });
  const c = items.find((i) => i.code === code)?.definition?.codes?.find((x) => x.code === v);
  return c ? codeLabel(c) : String(v);
}

/** Rows for a pv-dl, one per stored value, with the field's label. */
export function priceFieldRows(items: PriceFieldItem[], values: Record<string, FieldValue> | undefined) {
  return Object.entries(values ?? {}).map(
    ([code, v]) => html`<div class="pv-dl__row">
      <dt>${items.find((i) => i.code === code)?.label ?? code}</dt>
      <dd>${fieldValueText(items, code, v)}</dd>
    </div>`,
  );
}
