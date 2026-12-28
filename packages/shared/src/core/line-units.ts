/**
 * Quantity and rate arithmetic for lines entered in an item's second unit (stock counted in PCS,
 * bought or sold in BOX of 12). The API and the web use the same functions, so a prefilled line,
 * the preview and the saved document agree. Exact integer arithmetic on decimal strings.
 *
 * `uomFactor` is how many MAIN units one entered unit holds: "12" for a box of 12, "1" for the
 * main unit itself. A rate is always per the unit the line is entered in.
 *
 *   toMainQty('2', '12')             → '24'
 *   toEnteredQty('24', '12', 0)      → '2'      toEnteredQty('5', '12', 0) → null (not whole boxes)
 *   convertRate('120.00', '12', '1') → '10.00'  (per box → per piece)
 */

const DECIMAL = /^(\d+)(?:\.(\d{1,3}))?$/;

/** "12.5" → 12500n. Throws on anything but a non-negative number with up to 3 decimals. */
function toThousandths(value: string): bigint {
  const match = DECIMAL.exec(value.trim());
  if (!match) throw new Error(`Not a number with up to 3 decimals: "${value}"`);
  return BigInt((match[1] ?? '0') + (match[2] ?? '').padEnd(3, '0'));
}

function factorThousandths(uomFactor: string): bigint {
  const factor = toThousandths(uomFactor);
  if (factor === 0n) throw new Error('A unit factor must be above 0');
  return factor;
}

/** An integer scaled by 10^`scale` as plain text, without trailing zeros (24000n, 3 → "24"). */
function toText(scaled: bigint, scale: number): string {
  if (scale === 0) return scaled.toString();
  const digits = scaled.toString().padStart(scale + 1, '0');
  const fraction = digits.slice(-scale).replace(/0+$/, '');
  return fraction === '' ? digits.slice(0, -scale) : `${digits.slice(0, -scale)}.${fraction}`;
}

/**
 * The entered quantity in main units, exact and without trailing zeros. It may have more decimals
 * than the main unit allows (up to 6): such a quantity is refused by the API, never rounded.
 */
export function toMainQty(enteredQty: string, uomFactor: string): string {
  return toText(toThousandths(enteredQty) * factorThousandths(uomFactor), 6);
}

/**
 * A main-unit quantity in the unit of `uomFactor`, or null when it can't be written exactly with
 * that unit's `decimals` (5 pieces of a box of 12).
 */
export function toEnteredQty(mainQty: string, uomFactor: string, decimals: number): string | null {
  const factor = factorThousandths(uomFactor);
  const scaled = toThousandths(mainQty) * 10n ** BigInt(decimals);
  return scaled % factor === 0n ? toText(scaled / factor, decimals) : null;
}

/**
 * What is left of a quantity after `used` is taken off (received − returned), exact, as 3-decimal
 * text ("60.000"); null when nothing is left.
 */
export function remainingQty(total: string, used: string): string | null {
  const left = toThousandths(total) - toThousandths(used);
  if (left <= 0n) return null;
  const digits = left.toString().padStart(4, '0');
  return `${digits.slice(0, -3)}.${digits.slice(-3)}`;
}

/**
 * A rate per one unit as a rate per another, rounded half-up to the paisa. Equal factors return
 * the rate unchanged. Use it only to SUGGEST a rate when the unit changes: rounding makes
 * 100.00 per box of 12 into 8.33 per piece.
 */
export function convertRate(rate: string, fromFactor: string, toFactor: string): string {
  const from = factorThousandths(fromFactor);
  const to = factorThousandths(toFactor);
  if (from === to) return rate;
  // Thousandths of a rupee × to / from, brought to paise (÷ 10), half-up.
  const numerator = toThousandths(rate) * to;
  const denominator = from * 10n;
  const paise = (numerator * 2n + denominator) / (denominator * 2n);
  const text = paise.toString().padStart(3, '0');
  return `${text.slice(0, -2)}.${text.slice(-2)}`;
}

/** What is left on a source line, and the unit that line was entered in. */
export interface UnitPrefillSource {
  /** Pending / returnable / billable quantity, in the main unit. */
  mainQty: string;
  enteredUom: { id: string; decimals: number };
  uomFactor: string;
}

/** The unit part of a prefilled line: send `qty` and `uomId`; `uomFactor` prices it. */
export interface UnitPrefill {
  /** Null = the item's main unit. */
  uomId: string | null;
  uomFactor: string;
  /** In that unit. */
  qty: string;
}

/**
 * How to prefill a line from its source document: in the source line's unit when what is left is
 * exact in it (24 pieces → 2 BOX), else in the main unit (5 pieces of a box of 12 → 5). Its rate is
 * `convertRate(sourceRate, sourceUomFactor, prefill.uomFactor)`.
 */
export function prefillUnit(source: UnitPrefillSource): UnitPrefill {
  const { enteredUom, uomFactor, mainQty } = source;
  const entered = toEnteredQty(mainQty, uomFactor, enteredUom.decimals);
  return entered === null
    ? { uomId: null, uomFactor: '1', qty: mainQty }
    : { uomId: enteredUom.id, uomFactor, qty: entered };
}
