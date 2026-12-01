/** Swedish bank days (ADR 0042, punkt 7), against Easter and midsummer several years ahead. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addSwedishBankDays, easterSunday, isSwedishBankDay, nextSwedishBankDay, swedishHolidays } from '../src/index.ts';

test('Easter Sunday for years with an early and a late Easter', () => {
  assert.deepEqual([2026, 2027, 2028, 2029, 2030, 2038, 2285].map(easterSunday), ['2026-04-05', '2027-03-28', '2028-04-16', '2029-04-01', '2030-04-21', '2038-04-25', '2285-03-22']);
});

test('the moving holidays: Good Friday, Ascension Day, midsummer and All Saints', () => {
  const h = (y: number) => [...swedishHolidays(y)].filter(([, name]) => ['Good Friday', 'Easter Monday', 'Ascension Day', 'Midsummer Eve', "All Saints' Day"].includes(name)).map(([d]) => d);
  assert.deepEqual(h(2026), ['2026-04-03', '2026-04-06', '2026-05-14', '2026-06-19', '2026-10-31']);
  assert.deepEqual(h(2027), ['2027-03-26', '2027-03-29', '2027-05-06', '2027-06-25', '2027-11-06']);
  assert.deepEqual(h(2028), ['2028-04-14', '2028-04-17', '2028-05-25', '2028-06-23', '2028-11-04']);
});

test('weekends, holidays and eves are not bank days; the next one and counting skip them', () => {
  assert.deepEqual(['2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-28', '2026-12-31', '2027-01-04', '2026-06-06', '2026-06-08'].map(isSwedishBankDay), [true, false, false, false, true, false, true, false, true]);
  // Good Friday 2026 to the Tuesday after Easter Monday.
  assert.equal(nextSwedishBankDay('2026-04-03'), '2026-04-07');
  assert.equal(nextSwedishBankDay('2026-04-02'), '2026-04-02');
  // Six bank days before 7 January 2027: 5 and 4 January, 30, 29, 28 and 23 December, over Epiphany, the New Year and Christmas.
  assert.equal(addSwedishBankDays('2027-01-07', -6), '2026-12-23');
  assert.equal(addSwedishBankDays('2026-12-22', 2), '2026-12-28');
  assert.equal(addSwedishBankDays('2026-12-22', 0), '2026-12-22');
});
