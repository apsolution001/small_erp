import type { DiscountTotals, GstTotals, TaxMode } from '@erp/shared';
import { formatAmount } from './document-format';

/** "150.00" → "-150.00"; no discount stays "0.00". */
const minus = (amount: string) => (/[1-9]/.test(amount) ? `-${amount}` : amount);

/**
 * Totals of a priced document: taxable value, CGST + SGST (same state) or IGST (other state), and
 * the grand total.
 *
 * - View page: the server's numbers (`totals={po}` works, the document carries the total fields)
 *   and its `taxMode`.
 * - Form: a PREVIEW from `previewDocument(lines, taxMode)`, marked as such (`preview`), with how
 *   many lines are not counted yet. `taxMode` `null` (state unknown on this screen) shows one "GST"
 *   figure instead of the split.
 * - `discount` (quotations, sales orders, purchase orders) adds "Subtotal" and "Discount" above the taxable value.
 *
 *   <DocumentTotals totals={po} taxMode={po.taxMode} />
 *   <DocumentTotals totals={preview.totals} taxMode={taxMode} preview skipped={preview.skipped} />
 */
export function DocumentTotals({
  totals,
  taxMode,
  discount,
  preview = false,
  skipped = 0,
}: {
  totals: Pick<GstTotals, 'taxableTotal' | 'cgstTotal' | 'sgstTotal' | 'igstTotal' | 'grandTotal'>;
  taxMode: TaxMode | null;
  /** From `computeDiscountTotals`; left out: the two rows are not shown. */
  discount?: DiscountTotals;
  preview?: boolean;
  /** Preview only: lines left out because an input is not valid yet. */
  skipped?: number;
}) {
  const rows: [string, string][] = [];
  if (discount !== undefined) {
    rows.push(['Subtotal', discount.subtotal], ['Discount', minus(discount.discountTotal)]);
  }
  rows.push(['Taxable value', totals.taxableTotal]);
  if (taxMode === 'INTRA') {
    rows.push(['CGST', totals.cgstTotal], ['SGST', totals.sgstTotal]);
  } else if (taxMode === 'INTER') {
    rows.push(['IGST', totals.igstTotal]);
  } else {
    // Unknown mode: the preview computed the whole tax in the IGST slot (`previewDocument`).
    rows.push(['GST', totals.igstTotal]);
  }

  return (
    <div className="flex flex-col gap-2 sm:ml-auto sm:min-w-72">
      <dl className="flex flex-col gap-1">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-4">
            <dt className="text-muted-foreground">{label}</dt>
            <dd>{formatAmount(value)}</dd>
          </div>
        ))}
        <div className="flex justify-between gap-4 font-semibold">
          <dt>{preview ? 'Grand total (preview)' : 'Grand total'}</dt>
          <dd>{formatAmount(totals.grandTotal)}</dd>
        </div>
      </dl>
      {preview && (
        <p className="text-sm text-muted-foreground">
          {skipped > 0
            ? `Preview. ${String(skipped)} ${skipped === 1 ? 'line is' : 'lines are'} not counted until filled in. `
            : 'Preview. '}
          The saved document shows the final amounts.
        </p>
      )}
    </div>
  );
}
