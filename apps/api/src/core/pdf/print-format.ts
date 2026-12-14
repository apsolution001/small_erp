/**
 * How numbers and dates look on a printed document. Inputs are the API's own strings (numeric
 * columns as decimal text, dates as `YYYY-MM-DD`), formatted by string rules only: no float, no
 * time zone, so a PDF never shows a rounded amount or the day before.
 *
 * Pure, so it is unit-tested without a browser.
 */
import { INDIAN_STATES } from '@erp/shared';

const DECIMAL = /^(-?)(\d+)(?:\.(\d+))?$/;

function parseDecimal(value: string): { sign: string; whole: string; fraction: string } {
  const match = DECIMAL.exec(value.trim());
  if (!match) throw new Error(`Not a decimal number: "${value}"`);
  return { sign: match[1] ?? '', whole: match[2] ?? '0', fraction: match[3] ?? '' };
}

/** "1234567" → "12,34,567" (last three digits, then pairs). */
function groupIndian(whole: string): string {
  const digits = whole.replace(/^0+(?=\d)/, '');
  if (digits.length <= 3) return digits;
  const head = digits.slice(0, -3);
  const tail = digits.slice(-3);
  return `${head.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${tail}`;
}

/** An amount with 2 decimals and Indian grouping: "1234567.5" → "12,34,567.50". */
export function formatAmount(value: string): string {
  const { sign, whole, fraction } = parseDecimal(value);
  if (fraction.length > 2) throw new Error(`An amount has at most 2 decimals: "${value}"`);
  return `${sign}${groupIndian(whole)}.${fraction.padEnd(2, '0')}`;
}

/** Exact sum of non-negative amounts with up to 2 decimals, as decimal text ("12.30"). */
export function sumAmounts(values: readonly string[]): string {
  const paise = values.reduce((sum, value) => {
    const { sign, whole, fraction } = parseDecimal(value);
    if (sign !== '' || fraction.length > 2) throw new Error(`Not an amount: "${value}"`);
    return sum + BigInt(whole + fraction.padEnd(2, '0'));
  }, 0n);
  const text = paise.toString().padStart(3, '0');
  return `${text.slice(0, -2)}.${text.slice(-2)}`;
}

/**
 * A quantity with the unit's decimals ("12.500", 0 → "12"; "2.5", 3 → "2.500"). Digits beyond the
 * unit's decimals are kept when they are not zero, so a quantity is never shown rounded.
 */
export function formatQuantity(value: string, decimals: number): string {
  const { sign, whole, fraction } = parseDecimal(value);
  const significant = fraction.replace(/0+$/, '');
  const places = Math.max(decimals, significant.length);
  const digits = groupIndian(whole);
  return places === 0
    ? `${sign}${digits}`
    : `${sign}${digits}.${fraction.padEnd(places, '0').slice(0, places)}`;
}

/** A percent without trailing zeros: "18.00" → "18", "2.50" → "2.5". */
export function formatPercent(value: string | number): string {
  const { sign, whole, fraction } = parseDecimal(String(value));
  const significant = fraction.replace(/0+$/, '');
  return significant === '' ? `${sign}${whole}` : `${sign}${whole}.${significant}`;
}

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

/** `YYYY-MM-DD` → "11 Dec 2026"; null → null. */
export function formatDate(value: string | null): string | null {
  if (value === null) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const month = match ? MONTHS[Number(match[2]) - 1] : undefined;
  if (!match || month === undefined) throw new Error(`Not a YYYY-MM-DD date: "${value}"`);
  return `${match[3] ?? ''} ${month} ${match[1] ?? ''}`;
}

/** "27" → "Maharashtra (27)"; an unknown code prints as itself; null → null. */
export function formatState(stateCode: string | null): string | null {
  if (stateCode === null) return null;
  const name = Object.hasOwn(INDIAN_STATES, stateCode)
    ? INDIAN_STATES[stateCode as keyof typeof INDIAN_STATES]
    : null;
  return name === null ? stateCode : `${name} (${stateCode})`;
}
