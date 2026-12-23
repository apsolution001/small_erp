/**
 * GST calculation for priced document lines (purchase now, sales later). Owner decision
 * (2026-12-09): split by state — the party's state equals the company's state → CGST + SGST
 * (half each, INTRA); otherwise IGST (INTER). Calculation only; no GST filing.
 *
 * Money is handled as integer paise and quantities as integer thousandths, so there is no
 * floating-point drift. Inputs and outputs are decimal strings, exactly as the API stores them.
 *
 * A line may be entered in the item's second unit (BOX): `qty` is then the quantity AS ENTERED and
 * `rate` is per that same unit. Never mix a main-unit quantity with a rate per box.
 *
 * Per line: gross = qty × rate; discount = gross × discount% ; taxable = gross − discount;
 * tax = taxable × GST%; INTRA: CGST = round(tax / 2), SGST = tax − CGST (they always add up);
 * INTER: IGST = tax. Each amount is rounded half-up to the paisa; document totals are the sums of
 * the rounded line amounts (so lines and totals always agree on a printed document).
 */

export type TaxMode = 'INTRA' | 'INTER';

export interface GstLineInput {
  /** Quantity as entered, in the unit the rate is per; up to 3 decimals ("12.5"). */
  qty: string;
  /** Rate per that unit, up to 2 decimals ("120.50"). */
  rate: string;
  /** Discount percent, up to 2 decimals ("0", "5.5"). */
  discountPct: string;
  /** GST percent ("18"). */
  gstRate: number | string;
}

export interface GstLineAmounts {
  taxableAmount: string;
  cgstAmount: string;
  sgstAmount: string;
  igstAmount: string;
  lineTotal: string;
}

export interface GstTotals {
  taxableTotal: string;
  cgstTotal: string;
  sgstTotal: string;
  igstTotal: string;
  grandTotal: string;
}

/** INTRA when both states are known and equal; INTER otherwise (incl. unknown company state). */
export function taxModeFor(companyStateCode: string | null, partyStateCode: string): TaxMode {
  return companyStateCode !== null && companyStateCode === partyStateCode ? 'INTRA' : 'INTER';
}

/** "12.345" with `scale` 3 → 12345n. Throws on malformed input (validated before this runs). */
function toScaled(value: string | number, scale: number): bigint {
  const text = String(value).trim();
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) throw new Error(`Not a non-negative decimal: "${text}"`);
  const whole = match[1] ?? '0';
  const fraction = (match[2] ?? '').padEnd(scale, '0');
  if (fraction.length > scale)
    throw new Error(`Too many decimals in "${text}" (max ${String(scale)})`);
  return BigInt(whole + fraction);
}

/** Divides and rounds half-up (all values here are non-negative). */
function divRound(numerator: bigint, denominator: bigint): bigint {
  return (numerator * 2n + denominator) / (denominator * 2n);
}

function paiseToString(paise: bigint): string {
  const text = paise.toString().padStart(3, '0');
  return `${text.slice(0, -2)}.${text.slice(-2)}`;
}

/** Gross value and discount of one line in paise (internal). */
function grossPaise(line: Pick<GstLineInput, 'qty' | 'rate' | 'discountPct'>) {
  const qty = toScaled(line.qty, 3); // thousandths
  const rate = toScaled(line.rate, 2); // paise
  const discountPct = toScaled(line.discountPct, 2); // hundredths of a percent
  // gross paise = qty/1000 × rate
  const gross = divRound(qty * rate, 1000n);
  return { gross, discount: divRound(gross * discountPct, 10_000n) };
}

/** Amounts of one line in paise (internal). */
function linePaise(line: GstLineInput, mode: TaxMode) {
  const gst = toScaled(line.gstRate, 2); // hundredths of a percent
  const { gross, discount } = grossPaise(line);
  const taxable = gross - discount;
  const tax = divRound(taxable * gst, 10_000n);
  const cgst = mode === 'INTRA' ? divRound(tax, 2n) : 0n;
  const sgst = mode === 'INTRA' ? tax - cgst : 0n;
  const igst = mode === 'INTER' ? tax : 0n;
  return { taxable, cgst, sgst, igst, total: taxable + tax };
}

export function computeGstLine(line: GstLineInput, mode: TaxMode): GstLineAmounts {
  const p = linePaise(line, mode);
  return {
    taxableAmount: paiseToString(p.taxable),
    cgstAmount: paiseToString(p.cgst),
    sgstAmount: paiseToString(p.sgst),
    igstAmount: paiseToString(p.igst),
    lineTotal: paiseToString(p.total),
  };
}

export interface DiscountTotals {
  /** Value of the lines before discount. */
  subtotal: string;
  /** Discount given on all lines together. */
  discountTotal: string;
}

/**
 * How much discount a document gives, from its lines (nothing extra is stored). Rounded per line
 * exactly like the taxable value, so subtotal − discountTotal is always the taxable total.
 */
export function computeDiscountTotals(
  lines: readonly Pick<GstLineInput, 'qty' | 'rate' | 'discountPct'>[],
): DiscountTotals {
  let subtotal = 0n;
  let discountTotal = 0n;
  for (const line of lines) {
    const { gross, discount } = grossPaise(line);
    subtotal += gross;
    discountTotal += discount;
  }
  return { subtotal: paiseToString(subtotal), discountTotal: paiseToString(discountTotal) };
}

/** Line amounts plus document totals (sums of the rounded line amounts). */
export function computeGstDocument(
  lines: readonly GstLineInput[],
  mode: TaxMode,
): { lines: GstLineAmounts[]; totals: GstTotals } {
  let taxable = 0n;
  let cgst = 0n;
  let sgst = 0n;
  let igst = 0n;
  const amounts = lines.map((line) => {
    const p = linePaise(line, mode);
    taxable += p.taxable;
    cgst += p.cgst;
    sgst += p.sgst;
    igst += p.igst;
    return {
      taxableAmount: paiseToString(p.taxable),
      cgstAmount: paiseToString(p.cgst),
      sgstAmount: paiseToString(p.sgst),
      igstAmount: paiseToString(p.igst),
      lineTotal: paiseToString(p.total),
    };
  });
  return {
    lines: amounts,
    totals: {
      taxableTotal: paiseToString(taxable),
      cgstTotal: paiseToString(cgst),
      sgstTotal: paiseToString(sgst),
      igstTotal: paiseToString(igst),
      grandTotal: paiseToString(taxable + cgst + sgst + igst),
    },
  };
}
