/**
 * "Today" as the API means it: the calendar day in India (the owner's market), whatever the server's
 * own time zone is. Dates are `YYYY-MM-DD` text, as PostgreSQL `date` columns read back, so they
 * compare as text.
 *
 * The clock is read on every call, so a test can set it: `vi.useFakeTimers({ toFake: ['Date'] })`
 * then `vi.setSystemTime(…)` (fake only `Date`; the database driver needs the real timers).
 */

const INDIA_TIME_ZONE = 'Asia/Kolkata';

/** Today's date in India as `YYYY-MM-DD`. */
export function todayInIndia(now: Date = new Date()): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: INDIA_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}
