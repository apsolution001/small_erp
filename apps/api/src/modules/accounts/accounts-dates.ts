/**
 * Calendar dates of the Accounts module (payments and the reports). Dates are `YYYY-MM-DD` text, as
 * PostgreSQL `date` columns read back, so they compare as text and never meet a time zone. "Today"
 * is `todayInIndia` (`core/dates/india-date.ts`).
 */
import { fieldErrors } from '../../core/http/app-error.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `2026-12-05` → `05 Dec 2026` (the web app's format), for messages. */
export function formatDisplayDate(iso: string): string {
  const [year, month, day] = iso.split('-');
  const name = MONTHS[Number(month) - 1];
  return name === undefined ? iso : `${day ?? ''} ${name} ${year ?? ''}`;
}

/** Whole months from `from` to `to` inclusive (`2026-01-31`..`2026-03-01` → 3). */
export function monthsSpanned(from: string, to: string): number {
  const [fromYear = 0, fromMonth = 0] = from.split('-').map(Number);
  const [toYear = 0, toMonth = 0] = to.split('-').map(Number);
  return (toYear - fromYear) * 12 + (toMonth - fromMonth) + 1;
}

/** `dateFrom` after `dateTo` is a field error on `dateTo` (report filters). */
export function assertDateRange(range: {
  dateFrom?: string | undefined;
  dateTo?: string | undefined;
}): void {
  if (range.dateFrom === undefined || range.dateTo === undefined) return;
  if (range.dateFrom <= range.dateTo) return;
  throw fieldErrors([
    {
      path: 'dateTo',
      code: 'date_range',
      message: 'Use a "To" date on or after the "From" date.',
    },
  ]);
}
