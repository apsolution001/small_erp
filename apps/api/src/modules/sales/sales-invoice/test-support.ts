/**
 * Test seeds of the sales invoice tests (no test framework imports). Delivery challans and sales
 * orders are written straight into the database (their own APIs are built separately). A posted
 * challan gets its number from the numbering engine and takes its stock OUT through the stock
 * engine, exactly as the challan API does, so ledger = balance holds; seed stock in first.
 *
 *   await seedStock(db, co, co.steel.id, co.warehouse.id, '100');
 *   const dc = await seedChallan(db, co, { customerId: co.customerMh.id, lines: [{ itemId, qty: '10' }] });
 */
import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '../../../db/client.js';
import {
  deliveryChallanLines,
  deliveryChallans,
  salesOrderLines,
  salesOrders,
} from '../../../db/schema/index.js';
import { nextDocumentNumber } from '../../../core/numbering/numbering.service.js';
import { postStock, reverseStock } from '../../../core/stock/stock.service.js';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import { normalisePricedLine, priceLines } from '../../documents/document-lines.js';
import type { SalesCompany } from '../sales-common/test-support.js';

export interface SeededDocument {
  id: string;
  number: string | null;
  /** In the order of the input lines. */
  lineIds: string[];
}

/** A confirmed (default) sales order with priced lines; non-draft ones get a number. */
export async function seedSalesOrder(
  db: Db,
  co: SalesCompany,
  input: {
    customerId: string;
    lines: { itemId: string; qty: string; rate: string; discountPct?: string; gstRate: number }[];
    status?: string;
    documentDate?: string;
  },
): Promise<SeededDocument> {
  const status = input.status ?? 'CONFIRMED';
  const documentDate = input.documentDate ?? '2026-12-01';
  return withTenant(db, co.companyId, async (t) => {
    const number =
      status === 'DRAFT' ? null : await nextDocumentNumber(t, 'salesOrder', documentDate);
    const [header] = await t.tx
      .insert(salesOrders)
      .values({
        companyId: t.companyId,
        customerId: input.customerId,
        number,
        status,
        documentDate,
        taxMode: 'INTRA',
        createdBy: co.userId,
        updatedBy: co.userId,
      })
      .returning({ id: salesOrders.id });
    if (!header) throw new Error('Sales order not created');
    const priced = priceLines(
      input.lines.map((line) =>
        normalisePricedLine(
          { ...line, discountPct: line.discountPct ?? '0' },
          { qty: line.qty, enteredQty: line.qty, enteredUomId: '', uomFactor: '1' },
        ),
      ),
      'INTRA',
    );
    const lines = await t.tx
      .insert(salesOrderLines)
      .values(
        priced.lines.map((line, index) => ({
          companyId: t.companyId,
          documentId: header.id,
          lineNo: index + 1,
          itemId: line.itemId,
          qty: line.qty,
          enteredQty: line.qty,
          enteredUomId: sql`(select uom_id from items where id = ${line.itemId})`,
          uomFactor: '1',
          rate: line.rate,
          discountPct: line.discountPct,
          gstRate: String(line.gstRate),
          taxableAmount: line.taxableAmount,
          cgstAmount: line.cgstAmount,
          sgstAmount: line.sgstAmount,
          igstAmount: line.igstAmount,
          lineTotal: line.lineTotal,
        })),
      )
      .returning({ id: salesOrderLines.id, lineNo: salesOrderLines.lineNo });
    lines.sort((a, b) => a.lineNo - b.lineNo);
    return { id: header.id, number, lineIds: lines.map((line) => line.id) };
  });
}

/**
 * A delivery challan from `co.warehouse`. `POSTED` (default) takes a DCH number and posts its
 * stock OUT; `DRAFT` has neither.
 */
export async function seedChallan(
  db: Db,
  co: SalesCompany,
  input: {
    customerId: string;
    lines: { itemId: string; qty: string; salesOrderLineId?: string }[];
    salesOrderId?: string;
    status?: 'DRAFT' | 'POSTED';
    documentDate?: string;
  },
): Promise<SeededDocument> {
  const status = input.status ?? 'POSTED';
  const documentDate = input.documentDate ?? '2026-12-02';
  return withTenant(db, co.companyId, async (t) => {
    const number =
      status === 'POSTED' ? await nextDocumentNumber(t, 'deliveryChallan', documentDate) : null;
    const [header] = await t.tx
      .insert(deliveryChallans)
      .values({
        companyId: t.companyId,
        customerId: input.customerId,
        salesOrderId: input.salesOrderId ?? null,
        warehouseId: co.warehouse.id,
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
          salesOrderLineId: line.salesOrderLineId ?? null,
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
          warehouseId: co.warehouse.id,
          qty: line.qty,
          direction: 'OUT' as const,
          lineId: lines[index]?.id ?? null,
        })),
      });
    }
    return { id: header.id, number, lineIds: lines.map((line) => line.id) };
  });
}

/** Cancels a posted challan the way the challan API does (stock back in, status CANCELLED). */
export async function cancelChallan(db: Db, co: SalesCompany, id: string): Promise<void> {
  await withTenant(db, co.companyId, async (t) => {
    await reverseStock(t, { documentType: 'deliveryChallan', documentId: id, userId: co.userId });
    await t.tx
      .update(deliveryChallans)
      .set({ status: 'CANCELLED', cancelledAt: new Date(), cancelledBy: co.userId })
      .where(and(eq(deliveryChallans.companyId, t.companyId), eq(deliveryChallans.id, id)));
  });
}

/** Records a posted sales return on a challan line (only its `returned_qty`, as the return API does). */
export async function setReturnedQty(
  db: Db,
  co: SalesCompany,
  lineId: string,
  returnedQty: string,
): Promise<void> {
  await withTenant(db, co.companyId, async (t) => {
    await t.tx
      .update(deliveryChallanLines)
      .set({ returnedQty })
      .where(
        and(eq(deliveryChallanLines.companyId, t.companyId), eq(deliveryChallanLines.id, lineId)),
      );
  });
}
