/**
 * Live PREVIEW of a priced document's amounts while the user types (PO, purchase bill …). The
 * calculation is the shared one (`computeGstDocument` in `@erp/shared` core/gst.ts), so the preview
 * matches what the API will compute; after saving, the server's numbers are the truth and the View
 * page shows those. Pure, unit-tested.
 *
 * A line is only counted once every input is valid by the same shared schemas the API applies
 * (quantity, money, percent, GST rate); until then its amount shows "—" and it is left out of the
 * totals (`skipped` tells how many). Nothing here validates for the user: the backend does that.
 */
import {
  computeDiscountTotals,
  computeGstDocument,
  GST_RATES,
  moneySchema,
  percentSchema,
  quantitySchema,
  type DiscountTotals,
  type GstLineAmounts,
  type GstLineInput,
  type GstTotals,
  taxModeFor,
  type TaxMode,
} from '@erp/shared';

/** What the preview reads of a priced line (form values are the text the user typed). */
export interface PricedLinePreviewInput {
  /** As entered, in the unit `rate` is per (a form line's `qty`; an answer's `qty` is not that). */
  readonly qty: string;
  readonly rate?: string;
  readonly discountPct?: string;
  readonly gstRate?: string | number;
}

export interface DocumentPreview {
  /** One entry per line, `null` while that line is incomplete or invalid. */
  readonly lines: (GstLineAmounts | null)[];
  readonly totals: GstTotals;
  /** Value before discount and the discount given, of the counted lines. */
  readonly discount: DiscountTotals;
  /** Lines left out of the totals because an input is not valid yet. */
  readonly skipped: number;
}

const GST_RATE_TEXTS: readonly string[] = GST_RATES.map(String);

/** The line as `computeGstLine` input, or `null` when an input would not pass the API. */
export function toGstLineInput(line: PricedLinePreviewInput): GstLineInput | null {
  const qty = quantitySchema.safeParse(line.qty);
  const rate = moneySchema.safeParse(line.rate ?? '');
  const discount = percentSchema.safeParse(line.discountPct ?? '');
  const gstText = line.gstRate === undefined ? '' : String(line.gstRate).trim();
  if (!qty.success || !rate.success || !discount.success) return null;
  if (!GST_RATE_TEXTS.includes(gstText)) return null;
  return { qty: qty.data, rate: rate.data, discountPct: discount.data, gstRate: gstText };
}

/**
 * Amounts of every line and the document totals. `taxMode` `null` (the company's or the party's
 * state is not known on this screen) computes the tax as one figure, in the IGST slot, and
 * `DocumentTotals` labels it "GST" instead of splitting it.
 */
export function previewDocument(
  lines: readonly PricedLinePreviewInput[],
  taxMode: TaxMode | null,
): DocumentPreview {
  const inputs = lines.map(toGstLineInput);
  const valid = inputs.filter((input): input is GstLineInput => input !== null);
  const computed = computeGstDocument(valid, taxMode ?? 'INTER');
  let next = 0;
  const amounts = inputs.map((input) => {
    if (input === null) return null;
    const amount = computed.lines[next];
    next += 1;
    return amount ?? null;
  });
  return {
    lines: amounts,
    totals: computed.totals,
    discount: computeDiscountTotals(valid),
    skipped: inputs.length - valid.length,
  };
}

/**
 * Tax mode of the amount preview: `null` (one "GST" figure) unless both the company's state
 * (`useCompanyStateCode`: `undefined` = unknown) and the party's state are known; then the shared `taxModeFor`.
 */
export function previewTaxMode(
  companyStateCode: string | null | undefined,
  partyStateCode: string | null | undefined,
): TaxMode | null {
  if (companyStateCode === undefined || partyStateCode === null || partyStateCode === undefined) {
    return null;
  }
  return taxModeFor(companyStateCode, partyStateCode);
}
