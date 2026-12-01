/**
 * Swedish bank days (ADR 0042, punkt 7): every day but Saturday, Sunday, the
 * public holidays of the Swedish Public Holidays Act (SFS 1989:253), and midsummer
 * eve, Christmas eve and New Year's eve. Pure. Other markets get their
 * calendar when they need it.
 */
import { addDays, type ISODate } from './date.ts';

const pad = (n: number) => String(n).padStart(2, '0');
const day = (y: number, m: number, d: number): ISODate => `${y}-${pad(m)}-${pad(d)}`;

/** Easter Sunday in the Gregorian calendar (the anonymous algorithm, Meeus/Jones/Butcher). */
export function easterSunday(year: number): ISODate {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  return day(year, month, ((h + l - 7 * m + 114) % 31) + 1);
}

const weekday = (d: ISODate) => new Date(`${d}T00:00:00Z`).getUTCDay();

/** The first day from `from` on the weekday (0 Sunday … 6 Saturday). */
function firstOn(from: ISODate, wd: number): ISODate {
  let d = from;
  while (weekday(d) !== wd) d = addDays(d, 1);
  return d;
}

const cache = new Map<number, Set<ISODate>>();

/** The holidays and eves in a year that are not bank days, with their names. */
export function swedishHolidays(year: number): Map<ISODate, string> {
  const easter = easterSunday(year);
  const midsummer = firstOn(day(year, 6, 20), 6);
  return new Map<ISODate, string>([
    [day(year, 1, 1), "New Year's Day"],
    [day(year, 1, 6), 'Epiphany'],
    [addDays(easter, -2), 'Good Friday'],
    [easter, 'Easter Sunday'],
    [addDays(easter, 1), 'Easter Monday'],
    [day(year, 5, 1), 'May Day'],
    [addDays(easter, 39), 'Ascension Day'],
    [addDays(easter, 49), 'Whitsun'],
    [day(year, 6, 6), 'National Day'],
    [addDays(midsummer, -1), 'Midsummer Eve'],
    [midsummer, 'Midsummer Day'],
    [firstOn(day(year, 10, 31), 6), "All Saints' Day"],
    [day(year, 12, 24), 'Christmas Eve'],
    [day(year, 12, 25), 'Christmas Day'],
    [day(year, 12, 26), 'Boxing Day'],
    [day(year, 12, 31), "New Year's Eve"],
  ]);
}

export function isSwedishBankDay(d: ISODate): boolean {
  const wd = weekday(d);
  if (wd === 0 || wd === 6) return false;
  const year = Number(d.slice(0, 4));
  let set = cache.get(year);
  if (!set) {
    set = new Set(swedishHolidays(year).keys());
    cache.set(year, set);
  }
  return !set.has(d);
}

/** The day itself if it is a bank day, else the next one. */
export function nextSwedishBankDay(d: ISODate): ISODate {
  let x = d;
  while (!isSwedishBankDay(x)) x = addDays(x, 1);
  return x;
}

/** `n` bank days after (positive) or before (negative) the day, not counting the day itself. */
export function addSwedishBankDays(d: ISODate, n: number): ISODate {
  let x = d;
  const step = n < 0 ? -1 : 1;
  for (let left = Math.abs(n); left > 0; ) {
    x = addDays(x, step);
    if (isSwedishBankDay(x)) left--;
  }
  return x;
}
