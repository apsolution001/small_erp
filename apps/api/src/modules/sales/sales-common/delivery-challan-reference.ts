/**
 * For documents that refer to a delivery challan (sales invoice, sales return); the sales twin of
 * purchase `purchase-common/goods-receipt-reference.ts`.
 *
 * Cancelling a challan is refused while a non-cancelled invoice or return refers to it. The cancel
 * locks the challan row `FOR UPDATE` before it looks for such documents, so an invoice or return
 * that is saved or posted at the same moment must take this lock (`FOR SHARE`) on the challan
 * BEFORE it inserts or updates its own rows, then check `status === 'POSTED'`. Either the cancel
 * waits for the save and then sees the new reference, or the save waits for the cancel and then
 * sees `CANCELLED`. `FOR SHARE` lets any number of invoices / returns of one challan proceed side
 * by side.
 *
 * Several challans (an invoice): lock them in id order (`lockDeliveryChallansForReference`) so two
 * invoices of overlapping challans can't deadlock.
 */
import { and, asc, eq, inArray } from 'drizzle-orm';
import { deliveryChallans } from '../../../db/schema/index.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';

export interface DeliveryChallanReference {
  id: string;
  /** Null while DRAFT. */
  number: string | null;
  /** `DRAFT` | `POSTED` | `CANCELLED`. */
  status: string;
  documentDate: string;
  customerId: string;
  salesOrderId: string | null;
  warehouseId: string;
}

const referenceColumns = {
  id: deliveryChallans.id,
  number: deliveryChallans.number,
  status: deliveryChallans.status,
  documentDate: deliveryChallans.documentDate,
  customerId: deliveryChallans.customerId,
  salesOrderId: deliveryChallans.salesOrderId,
  warehouseId: deliveryChallans.warehouseId,
};

/** The challan of the company, locked `FOR SHARE` until the transaction ends; null when not found. */
export async function lockDeliveryChallanForReference(
  t: TenantTx,
  id: string,
): Promise<DeliveryChallanReference | null> {
  const [row] = await t.tx
    .select(referenceColumns)
    .from(deliveryChallans)
    .where(and(eq(deliveryChallans.companyId, t.companyId), eq(deliveryChallans.id, id)))
    .for('share');
  return row ?? null;
}

/**
 * The company's challans among `ids`, locked `FOR SHARE` in id order. Unknown or other-company ids
 * are simply absent from the answer (the caller reports them).
 */
export async function lockDeliveryChallansForReference(
  t: TenantTx,
  ids: readonly string[],
): Promise<DeliveryChallanReference[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  return t.tx
    .select(referenceColumns)
    .from(deliveryChallans)
    .where(and(eq(deliveryChallans.companyId, t.companyId), inArray(deliveryChallans.id, unique)))
    .orderBy(asc(deliveryChallans.id))
    .for('share');
}
