/**
 * The goods receipt side of a purchase return: read the GRN and its lines, and move the lines'
 * `returned_qty` when a return is posted or cancelled. Every query filters by `t.companyId`.
 *
 * Lock order of a return post (the same in every purchase document, to avoid deadlocks): the
 * return row → the GRN header (`FOR SHARE`: it cannot be cancelled underneath) → the GRN lines
 * (`FOR UPDATE`, id order: two returns of the same line queue here) → the stock engine's locks.
 */
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { goodsReceiptLines, goodsReceipts, items, uoms } from '../../../db/schema/index.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';

export interface GoodsReceiptForReturn {
  id: string;
  number: string | null;
  status: string;
  supplierId: string;
  warehouseId: string;
}

export interface GoodsReceiptLineForReturn {
  id: string;
  itemId: string;
  itemCode: string;
  uomCode: string;
  uomDecimals: number;
  /** Received (`numeric` text, 3 decimals). */
  qty: string;
  /** Already returned by POSTED returns (`numeric` text, 3 decimals). */
  returnedQty: string;
}

/** The GRN header, or null. `lock` takes `FOR SHARE` (post time). */
export async function findGoodsReceiptForReturn(
  t: TenantTx,
  id: string,
  options: { lock?: boolean } = {},
): Promise<GoodsReceiptForReturn | null> {
  const query = t.tx
    .select({
      id: goodsReceipts.id,
      number: goodsReceipts.number,
      status: goodsReceipts.status,
      supplierId: goodsReceipts.supplierId,
      warehouseId: goodsReceipts.warehouseId,
    })
    .from(goodsReceipts)
    .where(and(eq(goodsReceipts.companyId, t.companyId), eq(goodsReceipts.id, id)));
  const [row] = options.lock === true ? await query.for('share') : await query;
  return row ?? null;
}

/**
 * Lines of ONE GRN by id (a line of another GRN is simply missing from the map). `lock` takes
 * `FOR UPDATE` on the GRN lines only, in id order.
 */
export async function goodsReceiptLinesForReturn(
  t: TenantTx,
  goodsReceiptId: string,
  lineIds: readonly string[],
  options: { lock?: boolean } = {},
): Promise<Map<string, GoodsReceiptLineForReturn>> {
  if (lineIds.length === 0) return new Map();
  const query = t.tx
    .select({
      id: goodsReceiptLines.id,
      itemId: goodsReceiptLines.itemId,
      itemCode: items.code,
      uomCode: uoms.code,
      uomDecimals: uoms.decimals,
      qty: goodsReceiptLines.qty,
      returnedQty: goodsReceiptLines.returnedQty,
    })
    .from(goodsReceiptLines)
    .innerJoin(items, and(eq(items.id, goodsReceiptLines.itemId), eq(items.companyId, t.companyId)))
    .innerJoin(uoms, and(eq(uoms.id, items.uomId), eq(uoms.companyId, t.companyId)))
    .where(
      and(
        eq(goodsReceiptLines.companyId, t.companyId),
        eq(goodsReceiptLines.documentId, goodsReceiptId),
        inArray(goodsReceiptLines.id, [...lineIds]),
      ),
    )
    .orderBy(asc(goodsReceiptLines.id));
  const rows =
    options.lock === true ? await query.for('update', { of: goodsReceiptLines }) : await query;
  return new Map(rows.map((row) => [row.id, row]));
}

/**
 * Adds a signed delta (`numeric` text, e.g. `"2.500"` or `"-2.500"`) to each GRN line's
 * `returned_qty`. Callers hold the lines' `FOR UPDATE` lock and have checked the limits; the
 * table's CHECK (0 ≤ returned ≤ received) is the database's second net.
 */
export async function addReturnedQty(
  t: TenantTx,
  deltas: readonly { goodsReceiptLineId: string; delta: string }[],
): Promise<void> {
  for (const { goodsReceiptLineId, delta } of deltas) {
    const updated = await t.tx
      .update(goodsReceiptLines)
      .set({ returnedQty: sql`${goodsReceiptLines.returnedQty} + ${delta}::numeric` })
      .where(
        and(
          eq(goodsReceiptLines.companyId, t.companyId),
          eq(goodsReceiptLines.id, goodsReceiptLineId),
        ),
      )
      .returning({ id: goodsReceiptLines.id });
    if (updated.length === 0) {
      throw new Error(`GRN line ${goodsReceiptLineId} vanished while a return was posted`);
    }
  }
}
