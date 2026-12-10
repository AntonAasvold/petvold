import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatPickerDate, parsePickerDate, pickerI18n } from '../src/date-logic.ts';

test('a day is shown as ISO 8601 and read back from what a person types', () => {
  assert.equal(formatPickerDate({ year: 2026, month: 11, day: 1 }), '2026-12-01');
  for (const t of ['2026-12-01', '2026-12-1', ' 20261201 ', '2026/12/01', '2026.12.01']) assert.deepEqual(parsePickerDate(t), { year: 2026, month: 11, day: 1 }, t);
  for (const t of ['', '2026-02-30', '2026-13-01', '1/12/2026', '2026121', 'today']) assert.equal(parsePickerDate(t), undefined, t);
});

test('the texts come from the language, with Monday first', () => {
  const sv = pickerI18n('sv', { today: 'today', cancel: 'cancel', dialog: 'dialog' });
  // Vaadin wants Sunday first: Wednesday and Friday are the 4th and 6th.
  assert.deepEqual([sv.monthNames[0], sv.monthNames[11], sv.weekdays[3], sv.weekdays[5], sv.firstDayOfWeek], ['januari', 'december', 'onsdag', 'fredag', 1]);
  assert.equal(sv.formatTitle('december', 2026), 'december 2026');
  const en = pickerI18n('en', { today: 'Today', cancel: 'Cancel', dialog: 'Choose a date' });
  assert.deepEqual([en.monthNames[0], en.weekdaysShort[1], en.today], ['January', 'Mon', 'Today']);
});

test("Vaadin's usage statistics are replaced, so the back office sends nothing to Vaadin", async () => {
  const { NO_USAGE_STATISTICS } = await import('../vite.config.ts');
  for (const id of ['@vaadin/vaadin-usage-statistics', '@vaadin/vaadin-usage-statistics/vaadin-usage-statistics.js']) assert.ok(NO_USAGE_STATISTICS.find.test(id), id);
  const stub = await import(NO_USAGE_STATISTICS.replacement);
  assert.equal(stub.usageStatistics(), undefined);
});
