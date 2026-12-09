/**
 * Decimal-safe stock quantities. Quantities are `numeric(15,3)` in the database and decimal STRINGS
 * in the API (`"12.5"`, `"4.000"`); they are never JS floats (0.1 + 0.2 !== 0.3).
 *
 * For netting and comparison the engine works in integer thousandths held in a `bigint`
 * (`"12.345"` → `12345n`): exact for every value the column can hold.
 */

/** Digits before the point allowed by `numeric(15,3)`. */
const MAX_INTEGER_DIGITS = 12;
/** A positive input quantity: up to 12 digits, optional point and up to 3 decimals. */
const INPUT_PATTERN = new RegExp(`^\\d{1,${String(MAX_INTEGER_DIGITS)}}(\\.\\d{1,3})?$`);
/** A value read from the database (may be negative inside a computation, has up to 3 decimals). */
const DB_PATTERN = /^-?\d+(\.\d{1,3})?$/;

const SCALE = 1000n;

function toMilliUnchecked(value: string): bigint {
  const negative = value.startsWith('-');
  const unsigned = negative ? value.slice(1) : value;
  const [whole = '0', fraction = ''] = unsigned.split('.');
  const milli = BigInt(whole) * SCALE + BigInt(fraction.padEnd(3, '0'));
  return negative ? -milli : milli;
}

/** True when `value` is a valid, strictly positive line quantity (max 3 decimals). */
export function isValidQuantity(value: unknown): value is string {
  return typeof value === 'string' && INPUT_PATTERN.test(value) && toMilliUnchecked(value) > 0n;
}

/** A line quantity in thousandths. Throws on an invalid or non-positive quantity. */
export function quantityToMilli(value: string): bigint {
  if (!isValidQuantity(value)) throw new Error(`Invalid quantity "${String(value)}"`);
  return toMilliUnchecked(value);
}

/** A database `numeric` value (`"4.000"`, `"-1.5"`) in thousandths. */
export function numericToMilli(value: string): bigint {
  if (!DB_PATTERN.test(value)) throw new Error(`Invalid numeric value "${value}"`);
  return toMilliUnchecked(value);
}

/** Thousandths → `numeric` text with exactly 3 decimals (`12345n` → `"12.345"`). */
export function milliToNumeric(milli: bigint): string {
  const negative = milli < 0n;
  const abs = negative ? -milli : milli;
  const whole = (abs / SCALE).toString();
  const fraction = (abs % SCALE).toString().padStart(3, '0');
  return `${negative ? '-' : ''}${whole}.${fraction}`;
}

/** Thousandths → text for people: no trailing zeros (`4000n` → `"4"`, `4500n` → `"4.5"`). */
export function milliToDisplay(milli: bigint): string {
  return milliToNumeric(milli).replace(/\.?0+$/, '');
}
