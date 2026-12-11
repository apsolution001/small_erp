import { BILL_PAYMENT_STATUSES, type BillPaymentStatus } from '@erp/shared';
import { DocumentStatusBadge } from '@/components/document/DocumentStatusBadge';
import type { DocumentStatusKind } from '@/components/document/document-status';

/** Unpaid and partly paid are still open; paid is done. */
const PAYMENT_KINDS = {
  UNPAID: 'open',
  PARTLY_PAID: 'open',
  PAID: 'done',
} as const satisfies Record<BillPaymentStatus, DocumentStatusKind>;

/** How much of a posted bill is paid: Unpaid / Partly paid / Paid (labels from the backend). */
export function BillPaymentBadge({ status }: { status: BillPaymentStatus }) {
  return (
    <DocumentStatusBadge status={status} labels={BILL_PAYMENT_STATUSES} kinds={PAYMENT_KINDS} />
  );
}
