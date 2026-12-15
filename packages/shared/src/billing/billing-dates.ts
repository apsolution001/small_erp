/**
 * Calendar-date arithmetic for subscription billing, on `YYYY-MM-DD` strings (the form Postgres
 * `date` columns and the shared schemas use). Pure, no IO, no time zone of the machine involved:
 * every date is handled as a UTC calendar day, and "today" is the India date (Asia/Kolkata,
 * UTC+05:30, no daylight saving: the product's market, as for follow-ups and accounts).
 *
 * ISO dates compare correctly as strings (`'2027-01-31' < '2027-02-01'`), so callers may use
 * `<` / `<=` on them directly.
 */

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;
/** India Standard Time is UTC+05:30 all year. */
const INDIA_OFFSET_MS = (5 * 60 + 30) * 60_000;

export interface DateParts {
  year: number;
  /** 1–12 */
  month: number;
  day: number;
}

/** Days in `month` (1–12) of `year`. */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** The parts of a real `YYYY-MM-DD` date; throws on anything else (a caller bug, not user input). */
export function isoDateParts(value: string): DateParts {
  const match = ISO_DATE.exec(value);
  const year = Number(match?.[1]);
  const month = Number(match?.[2]);
  const day = Number(match?.[3]);
  if (!match || year < 1 || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    throw new Error(`Invalid date "${value}" (expected YYYY-MM-DD)`);
  }
  return { year, month, day };
}

/** `YYYY-MM-DD` of the given parts (month may overflow; `Date.UTC` normalises it). */
export function isoDateOf(year: number, month: number, day: number): string {
  return new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);
}

function utcMs(value: string): number {
  const { year, month, day } = isoDateParts(value);
  return Date.UTC(year, month - 1, day);
}

/** `value` moved by `days` (negative goes back). */
export function addDaysIso(value: string, days: number): string {
  if (!Number.isInteger(days)) throw new Error(`Days must be a whole number, got ${String(days)}`);
  return new Date(utcMs(value) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Number of days from `from` to `to`, both counted (`2027-01-01`..`2027-01-01` = 1). */
export function daysInclusive(from: string, to: string): number {
  return Math.round((utcMs(to) - utcMs(from)) / DAY_MS) + 1;
}

/** Today's date in India for the instant `now`. */
export function indiaToday(now: Date): string {
  const ms = now.getTime();
  if (Number.isNaN(ms)) throw new Error('Invalid date given as "now"');
  return new Date(ms + INDIA_OFFSET_MS).toISOString().slice(0, 10);
}
