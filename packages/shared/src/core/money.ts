/**
 * Money arithmetic on decimal strings, as integer paise (no floating point). Used where amounts are
 * compared or added outside the database: payment allocation checks (API) and the payment form's
 * "fill oldest first" and TDS prefill (web), so both sides compute the same figures.
 *
 *   toPaise('1234.5') → 123450n        paiseToMoney(-5n) → '-0.05'
 *   percentOfPaise(100000n, '1.5') → 1500n   (half-up to the paisa)
 */

const DECIMAL = /^(-?)(\d+)(?:\.(\d{1,2}))?$/;

/** `"1234.5"` → `123450n`; negative allowed (`"-1.00"`). Throws on anything else. */
export function toPaise(value: string): bigint {
  const match = DECIMAL.exec(value.trim());
  if (!match) throw new Error(`Not a money amount: "${value}"`);
  const [, sign = '', whole = '0', fraction = ''] = match;
  const paise = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  return sign === '-' ? -paise : paise;
}

/** `toPaise` for text that may be blank or malformed (form input): `null` then. */
export function tryPaise(value: string): bigint | null {
  return DECIMAL.test(value.trim()) ? toPaise(value) : null;
}

/** `123450n` → `"1234.50"`; `-5n` → `"-0.05"`. */
export function paiseToMoney(paise: bigint): string {
  const negative = paise < 0n;
  const text = (negative ? -paise : paise).toString().padStart(3, '0');
  return `${negative ? '-' : ''}${text.slice(0, -2)}.${text.slice(-2)}`;
}

/** Sum of money strings. */
export function sumMoney(values: readonly string[]): string {
  return paiseToMoney(values.reduce((total, value) => total + toPaise(value), 0n));
}

/**
 * `percent` % of an amount in paise, rounded half-up to the paisa (non-negative inputs).
 * `percent` is a decimal string with up to 2 decimals (`"1"`, `"0.75"`).
 */
export function percentOfPaise(paise: bigint, percent: string): bigint {
  const hundredths = toPaise(percent); // 1.5 % → 150 hundredths of a percent
  const numerator = paise * hundredths;
  const denominator = 10_000n;
  return (numerator * 2n + denominator) / (denominator * 2n);
}
