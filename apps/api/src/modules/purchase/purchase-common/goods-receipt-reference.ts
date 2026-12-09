/**
 * For documents that refer to a goods receipt (purchase bill, purchase return).
 *
 * Cancelling a GRN is refused while a non-cancelled bill or return refers to it. The cancel locks
 * the GRN row `FOR UPDATE` before it looks for such documents, so a bill or return that is saved or
 * posted at the same moment must take this lock (`FOR SHARE`) on the GRN BEFORE it inserts or
 * updates its own rows, then check `status === 'POSTED'`. Either the cancel waits for the save and
 * then sees the new reference, or the save waits for the cancel and then sees `CANCELLED`.
 * `FOR SHARE` lets any number of bills / returns of one GRN proceed side by side.
 */
import { and, eq } from 'drizzle-orm';
import { goodsReceipts } from '../../../db/schema/index.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';

export interface GoodsReceiptReference {
  id: string;
  /** Null while DRAFT. */
  number: string | null;
  /** `DRAFT` | `POSTED` | `CANCELLED`. */
  status: string;
  documentDate: string;
  supplierId: string;
  purchaseOrderId: string | null;
  warehouseId: string;
}

/** The GRN of the company, locked `FOR SHARE` until the transaction ends; null when not found. */
export async function lockGoodsReceiptForReference(
  t: TenantTx,
  id: string,
): Promise<GoodsReceiptReference | null> {
  const [row] = await t.tx
    .select({
      id: goodsReceipts.id,
      number: goodsReceipts.number,
      status: goodsReceipts.status,
      documentDate: goodsReceipts.documentDate,
      supplierId: goodsReceipts.supplierId,
      purchaseOrderId: goodsReceipts.purchaseOrderId,
      warehouseId: goodsReceipts.warehouseId,
    })
    .from(goodsReceipts)
    .where(and(eq(goodsReceipts.companyId, t.companyId), eq(goodsReceipts.id, id)))
    .for('share');
  return row ?? null;
}
