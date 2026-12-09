/**
 * Pure parts of the document number `PPP-MMYY-NNNN` (document-numbering skill, owner 2026-12-09):
 * - `PPP`: the company's 3-letter prefix for the document type (A–Z, upper case);
 * - `MMYY`: month + 2-digit year of the DOCUMENT date (not the save date);
 * - `NNNN`: the month's series, 0000 to 9999 (never 5 digits).
 *
 * The database part (prefix lookup + atomic counter) is in `numbering.service.ts`.
 */

/** Highest series number of a month; the next save after it is blocked. */
export const MAX_SERIES_NO = 9999;

const PREFIX_PATTERN = /^[A-Z]{3}$/;
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Validates a calendar date written `YYYY-MM-DD` (the form Postgres `date` columns and the shared
 * schemas use) and returns its parts. Strings avoid time-zone shifts: a `Date` at local midnight
 * can fall in the previous month in UTC. Returns null for anything that is not a real date.
 */
export function parseIsoDate(value: string): { year: number; month: number; day: number } | null {
  const match = ISO_DATE_PATTERN.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1) return null;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day > daysInMonth) return null;
  return { year, month, day };
}

/** `MMYY` of a `YYYY-MM-DD` document date (`2026-11-30` → `1126`). Throws on an invalid date. */
export function periodOf(documentDate: string): string {
  const parts = parseIsoDate(documentDate);
  if (!parts) throw new Error(`Invalid document date "${documentDate}" (expected YYYY-MM-DD)`);
  const mm = String(parts.month).padStart(2, '0');
  const yy = String(parts.year % 100).padStart(2, '0');
  return `${mm}${yy}`;
}

/** `PPP-MMYY-NNNN`. Throws when a part is outside the fixed format (a bug, not a user error). */
export function formatDocumentNumber(prefix: string, periodMmyy: string, seriesNo: number): string {
  if (!PREFIX_PATTERN.test(prefix)) throw new Error(`Invalid document prefix "${prefix}"`);
  if (!/^(0[1-9]|1[0-2])\d{2}$/.test(periodMmyy)) {
    throw new Error(`Invalid document period "${periodMmyy}"`);
  }
  if (!Number.isInteger(seriesNo) || seriesNo < 0 || seriesNo > MAX_SERIES_NO) {
    throw new Error(`Invalid document series number ${String(seriesNo)}`);
  }
  return `${prefix}-${periodMmyy}-${String(seriesNo).padStart(4, '0')}`;
}
