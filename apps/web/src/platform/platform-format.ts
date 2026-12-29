/** How the master admin screens show money that the API sends as whole rupees (prices). */
import type { PlatformPaymentRow } from '@erp/shared';
import { formatAmount } from '@/components/document/document-format';

/** Who filled a payment record. */
export const PAYMENT_SOURCE_LABELS: Readonly<Record<PlatformPaymentRow['source'], string>> = {
  MANUAL: 'By hand',
  RAZORPAY: 'Razorpay',
};

/** The GST inside a payment; "—" for payments from before GST. */
export function formatGst(gstAmount: string | null): string {
  return gstAmount === null ? '—' : formatAmount(gstAmount);
}

/** Whole rupees per month, e.g. `400` → `400.00`, `12500` → `12,500.00`. */
export function formatRupees(rupees: number): string {
  return formatAmount(String(rupees));
}
