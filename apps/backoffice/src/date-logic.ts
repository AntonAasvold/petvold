/**
 * Dates in <pv-date> (docs/teknik/designsystem.md): the texts and the format for
 * Vaadin's date picker. Pure: no DOM, no Lit. Dates are shown and typed as ISO
 * 8601 (2026-12-01), the Swedish standard and the API's format, in both languages.
 */

/** A day as Vaadin's date picker gives it: the month counts from 0. */
export interface PickerDate {
  day: number;
  month: number;
  year: number;
}

export interface PickerTexts {
  today: string;
  cancel: string;
  dialog: string;
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** 2026-12-01 for { year: 2026, month: 11, day: 1 }. */
export function formatPickerDate(d: PickerDate): string {
  return `${pad(d.year, 4)}-${pad(d.month + 1)}-${pad(d.day)}`;
}

/**
 * What a person typed, as a day: 2026-12-01, 2026-12-1, 20261201 or 2026/12/01.
 * Undefined for anything else, and for a day that does not exist (2026-02-30).
 */
export function parsePickerDate(text: string): PickerDate | undefined {
  const t = text.trim();
  const m = /^(\d{4})[-/.]?(\d{1,2})[-/.]?(\d{1,2})$/.exec(t);
  if (!m || (!/[-/.]/.test(t) && t.length !== 8)) return undefined;
  const [year, month, day] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
  const d = new Date(Date.UTC(year, month, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month || d.getUTCDate() !== day) return undefined;
  return { year, month, day };
}

/** Month and weekday names in the language, from Intl. Weekdays start on Sunday, as Vaadin wants. */
export function pickerI18n(locale: string, texts: PickerTexts) {
  const name = (opts: Intl.DateTimeFormatOptions, at: number) => new Intl.DateTimeFormat(locale, { ...opts, timeZone: 'UTC' }).format(at);
  // 2026-01-04 is a Sunday.
  const days = Array.from({ length: 7 }, (_, i) => Date.UTC(2026, 0, 4 + i));
  return {
    monthNames: Array.from({ length: 12 }, (_, m) => name({ month: 'long' }, Date.UTC(2026, m, 1))),
    weekdays: days.map((d) => name({ weekday: 'long' }, d)),
    weekdaysShort: days.map((d) => name({ weekday: 'short' }, d)),
    // Monday, in every market Petvold has (ISO 8601).
    firstDayOfWeek: 1,
    today: texts.today,
    cancel: texts.cancel,
    dialogAccessibleName: texts.dialog,
    formatDate: formatPickerDate,
    parseDate: parsePickerDate,
    formatTitle: (monthName: string, fullYear: number) => `${monthName} ${fullYear}`,
  };
}
