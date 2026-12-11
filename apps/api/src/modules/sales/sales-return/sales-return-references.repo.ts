/**
 * The delivery challan side of a sales return: read the challan's lines, and move their
 * `returned_qty` when a return is posted or cancelled. Every query filters by `t.companyId`.
 * The challan header itself is read (and locked `FOR SHARE`) through
 * `sales-common/delivery-challan-reference.ts`, the lock every document referring to a challan takes.
 *
 * Lock order of a return save / post / cancel (the same in every sales document, to avoid
 * deadlocks): the return row → the challan header (`FOR SHARE`: it cannot be cancelled underneath)
 * → the challan lines (`FOR UPDATE`, id order: two returns of the same line queue here) → the
 * stock engine's locks.
 */
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { deliveryChallanLines, items, uoms } from '../../../db/schema/index.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';

export interface DeliveryChallanLineForReturn {
  id: string;
  itemId: string;
  itemCode: string;
  uomCode: string;
  uomDecimals: number;
  /** Delivered (`numeric` text, 3 decimals). */
  qty: string;
  /** Already returned by POSTED sales returns (`numeric` text, 3 decimals). */
  returnedQty: string;
}

/**
 * Lines of ONE challan by id (a line of another challan, or of another company, is simply missing
 * from the map). `lock` takes `FOR UPDATE` on the challan lines only, in id order.
 */
export async function deliveryChallanLinesForReturn(
  t: TenantTx,
  deliveryChallanId: string,
  lineIds: readonly string[],
  options: { lock?: boolean } = {},
): Promise<Map<string, DeliveryChallanLineForReturn>> {
  if (lineIds.length === 0) return new Map();
  const query = t.tx
    .select({
      id: deliveryChallanLines.id,
      itemId: deliveryChallanLines.itemId,
      itemCode: items.code,
      uomCode: uoms.code,
      uomDecimals: uoms.decimals,
      qty: deliveryChallanLines.qty,
      returnedQty: deliveryChallanLines.returnedQty,
    })
    .from(deliveryChallanLines)
    .innerJoin(
      items,
      and(eq(items.id, deliveryChallanLines.itemId), eq(items.companyId, t.companyId)),
    )
    .innerJoin(uoms, and(eq(uoms.id, items.uomId), eq(uoms.companyId, t.companyId)))
    .where(
      and(
        eq(deliveryChallanLines.companyId, t.companyId),
        eq(deliveryChallanLines.documentId, deliveryChallanId),
        inArray(deliveryChallanLines.id, [...lineIds]),
      ),
    )
    .orderBy(asc(deliveryChallanLines.id));
  const rows =
    options.lock === true ? await query.for('update', { of: deliveryChallanLines }) : await query;
  return new Map(rows.map((row) => [row.id, row]));
}

/**
 * Adds a signed delta (`numeric` text, e.g. `"2.500"` or `"-2.500"`) to each challan line's
 * `returned_qty`. Callers hold the lines' `FOR UPDATE` lock and have checked the limits; the
 * table's CHECKs (0 ≤ returned ≤ delivered) are the database's second net.
 */
export async function addReturnedQty(
  t: TenantTx,
  deltas: readonly { deliveryChallanLineId: string; delta: string }[],
): Promise<void> {
  for (const { deliveryChallanLineId, delta } of deltas) {
    const updated = await t.tx
      .update(deliveryChallanLines)
      .set({ returnedQty: sql`${deliveryChallanLines.returnedQty} + ${delta}::numeric` })
      .where(
        and(
          eq(deliveryChallanLines.companyId, t.companyId),
          eq(deliveryChallanLines.id, deliveryChallanLineId),
        ),
      )
      .returning({ id: deliveryChallanLines.id });
    if (updated.length === 0) {
      throw new Error(`Challan line ${deliveryChallanLineId} vanished while a return was posted`);
    }
  }
}
