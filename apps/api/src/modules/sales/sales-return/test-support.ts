/**
 * Test helpers of the sales return tests (no test framework imports): delivery challans written
 * straight into the database the way the challan API leaves them (POSTED: a DCH number and its
 * stock OUT through the stock engine; DRAFT: no number, no stock; CANCELLED: stock reversed).
 * The return tests use these instead of the challan service, so they depend only on the tables.
 */
import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '../../../db/client.js';
import { deliveryChallanLines, deliveryChallans } from '../../../db/schema/index.js';
import { nextDocumentNumber } from '../../../core/numbering/numbering.service.js';
import { postStock, reverseStock } from '../../../core/stock/stock.service.js';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import type { SalesCompany } from '../sales-common/test-support.js';

export interface SeededChallan {
  id: string;
  number: string | null;
  /** In line order. */
  lineIds: string[];
}

/**
 * A challan of `co` with its lines. POSTED (the default) takes the quantities out of
 * `warehouseId` through the stock engine, so the warehouse must hold them (`seedStock`).
 */
export async function seedDeliveryChallan(
  db: Db,
  co: SalesCompany,
  input: {
    customerId?: string;
    warehouseId?: string;
    lines: { itemId: string; qty: string }[];
    status?: 'DRAFT' | 'POSTED';
    documentDate?: string;
  },
): Promise<SeededChallan> {
  const status = input.status ?? 'POSTED';
  const documentDate = input.documentDate ?? '2026-12-02';
  const warehouseId = input.warehouseId ?? co.warehouse.id;
  return withTenant(db, co.companyId, async (t) => {
    const number =
      status === 'POSTED' ? await nextDocumentNumber(t, 'deliveryChallan', documentDate) : null;
    const [header] = await t.tx
      .insert(deliveryChallans)
      .values({
        companyId: t.companyId,
        customerId: input.customerId ?? co.customerMh.id,
        warehouseId,
        number,
        status,
        documentDate,
        createdBy: co.userId,
        updatedBy: co.userId,
        ...(status === 'POSTED' ? { postedAt: new Date(), postedBy: co.userId } : {}),
      })
      .returning({ id: deliveryChallans.id });
    if (!header) throw new Error('Delivery challan not created');
    const lines = await t.tx
      .insert(deliveryChallanLines)
      .values(
        input.lines.map((line, index) => ({
          companyId: t.companyId,
          documentId: header.id,
          lineNo: index + 1,
          itemId: line.itemId,
          qty: line.qty,
          enteredQty: line.qty,
          enteredUomId: sql`(select uom_id from items where id = ${line.itemId})`,
          uomFactor: '1',
        })),
      )
      .returning({ id: deliveryChallanLines.id, lineNo: deliveryChallanLines.lineNo });
    lines.sort((a, b) => a.lineNo - b.lineNo);
    if (status === 'POSTED') {
      await postStock(t, {
        documentType: 'deliveryChallan',
        documentId: header.id,
        postingDate: documentDate,
        userId: co.userId,
        lines: input.lines.map((line, index) => ({
          itemId: line.itemId,
          warehouseId,
          qty: line.qty,
          direction: 'OUT' as const,
          lineId: lines[index]?.id ?? null,
        })),
      });
    }
    return { id: header.id, number, lineIds: lines.map((line) => line.id) };
  });
}

/** Cancels a posted challan the way the challan API does (stock back IN, status CANCELLED). */
export async function cancelDeliveryChallan(db: Db, co: SalesCompany, id: string): Promise<void> {
  await withTenant(db, co.companyId, async (t) => {
    await reverseStock(t, { documentType: 'deliveryChallan', documentId: id, userId: co.userId });
    await t.tx
      .update(deliveryChallans)
      .set({ status: 'CANCELLED', cancelledAt: new Date(), cancelledBy: co.userId })
      .where(and(eq(deliveryChallans.companyId, t.companyId), eq(deliveryChallans.id, id)));
  });
}

/** `returned_qty` of a challan line (`numeric` text), read outside any tenant. */
export async function challanLineReturnedQty(db: Db, lineId: string): Promise<string | undefined> {
  const [row] = await db
    .select({ returnedQty: deliveryChallanLines.returnedQty })
    .from(deliveryChallanLines)
    .where(eq(deliveryChallanLines.id, lineId));
  return row?.returnedQty;
}
