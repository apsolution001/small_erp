/** How the master admin screens show money that the API sends as whole rupees (prices). */
import { formatAmount } from '@/components/document/document-format';

/** The GST inside a payment; "—" for payments from before GST. */
export function formatGst(gstAmount: string | null): string {
  return gstAmount === null ? '—' : formatAmount(gstAmount);
}

/** Whole rupees per month, e.g. `400` → `400.00`, `12500` → `12,500.00`. */
export function formatRupees(rupees: number): string {
  return formatAmount(String(rupees));
}
