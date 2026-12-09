/**
 * How document screens show dates, amounts and quantities. Pure, unit-tested.
 *
 * Amounts and quantities travel as decimal strings (`"1234.50"`, `"12.500"`) and are formatted as
 * strings too: never through a JavaScript number, so nothing is rounded on the way to the screen.
 */
import { format, isValid, parseISO } from 'date-fns';

const pad = (value: number) => String(value).padStart(2, '0');

/** Today in the user's time zone as `YYYY-MM-DD` (the default document date of a new document). */
export function todayIso(now: Date = new Date()): string {
  return `${String(now.getFullYear())}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** `2026-12-09` → `09 Dec 2026`; anything else is shown as it came. */
export function formatDate(iso: string | null | undefined): string {
  if (iso === null || iso === undefined || iso === '') return '';
  const date = parseISO(iso);
  return isValid(date) ? format(date, 'dd MMM yyyy') : iso;
}

const DECIMAL = /^(-?)(\d+)(?:\.(\d+))?$/;

/** Indian digit grouping of a whole number: `1234567` → `12,34,567`. */
function groupIndian(whole: string): string {
  if (whole.length <= 3) return whole;
  const last3 = whole.slice(-3);
  const rest = whole.slice(0, -3);
  const pairs = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${pairs},${last3}`;
}

/**
 * Money with 2 decimals and Indian grouping: `"1234567.5"` → `"12,34,567.50"`. A value that is not
 * a decimal string is returned unchanged (never hidden).
 */
export function formatAmount(value: string): string {
  const match = DECIMAL.exec(value.trim());
  if (!match) return value;
  const [, sign = '', whole = '0', fraction = ''] = match;
  const cents = fraction.length >= 2 ? fraction : fraction.padEnd(2, '0');
  return `${sign}${groupIndian(whole.replace(/^0+(?=\d)/, ''))}.${cents}`;
}

/**
 * A quantity shown with the unit's decimals: zeros beyond `decimals` are dropped, a non-zero digit
 * never is. `"10.000"` (0 decimals) → `"10"`; `"12.500"` (2) → `"12.50"`; `"12.500"` (0) → `"12.5"`.
 */
export function formatQuantity(value: string, decimals = 3): string {
  const match = DECIMAL.exec(value.trim());
  if (!match) return value;
  const [, sign = '', whole = '0', fraction = ''] = match;
  let digits = fraction;
  while (digits.length > decimals && digits.endsWith('0')) digits = digits.slice(0, -1);
  return digits === '' ? `${sign}${whole}` : `${sign}${whole}.${digits}`;
}
