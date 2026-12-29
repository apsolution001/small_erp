/**
 * GST on the Small ERP subscription (owner, 2026-12-29: "now I have GST, so include it, always").
 * Plan prices (`pricing.ts`) are WITHOUT GST; 18% is added on top of every subscription payment.
 *
 * - Place of supply = the customer's billing state. Same state as the seller → CGST + SGST (half
 *   each); another state → IGST. An unknown customer state counts as the seller's own state.
 * - `addSubscriptionGst` prices a checkout or a quote (price → total).
 * - `splitSubscriptionGst` works back from the money actually received (total → taxable + tax), so
 *   an invoice always adds up to the paid amount exactly.
 */
import { computeGstLine, taxModeFor } from '../core/gst.js';
import { paiseToMoney, toPaise } from '../core/money.js';

export const SUBSCRIPTION_GST_RATE = 18;

export interface SubscriptionGstAmounts {
  taxableAmount: string;
  cgstAmount: string;
  sgstAmount: string;
  igstAmount: string;
  /** cgst + sgst + igst. */
  gstAmount: string;
  /** What the customer pays: taxable + GST. */
  totalAmount: string;
}

function modeFor(sellerStateCode: string, customerStateCode: string | null) {
  return taxModeFor(sellerStateCode, customerStateCode ?? sellerStateCode);
}

/** GST added on top of `taxableAmount` (money string). */
export function addSubscriptionGst(
  taxableAmount: string,
  sellerStateCode: string,
  customerStateCode: string | null,
): SubscriptionGstAmounts {
  const line = computeGstLine(
    { qty: '1', rate: taxableAmount, discountPct: '0', gstRate: SUBSCRIPTION_GST_RATE },
    modeFor(sellerStateCode, customerStateCode),
  );
  return {
    taxableAmount: line.taxableAmount,
    cgstAmount: line.cgstAmount,
    sgstAmount: line.sgstAmount,
    igstAmount: line.igstAmount,
    gstAmount: paiseToMoney(toPaise(line.lineTotal) - toPaise(line.taxableAmount)),
    totalAmount: line.lineTotal,
  };
}

/** The GST contained in `totalAmount` (money string, GST included), half-up to the paisa. */
export function splitSubscriptionGst(
  totalAmount: string,
  sellerStateCode: string,
  customerStateCode: string | null,
): SubscriptionGstAmounts {
  const total = toPaise(totalAmount);
  const divisor = BigInt(100 + SUBSCRIPTION_GST_RATE);
  const taxable = (total * 200n + divisor) / (divisor * 2n);
  const tax = total - taxable;
  const intra = modeFor(sellerStateCode, customerStateCode) === 'INTRA';
  const cgst = intra ? (tax + 1n) / 2n : 0n;
  return {
    taxableAmount: paiseToMoney(taxable),
    cgstAmount: paiseToMoney(cgst),
    sgstAmount: paiseToMoney(intra ? tax - cgst : 0n),
    igstAmount: paiseToMoney(intra ? 0n : tax),
    gstAmount: paiseToMoney(tax),
    totalAmount: paiseToMoney(total),
  };
}
