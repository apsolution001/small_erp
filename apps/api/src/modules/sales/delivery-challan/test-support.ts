/**
 * Delivery challan test helpers (no test framework imports). The sales order API is built
 * separately, so these tests put sales orders straight into the database (as the owner, outside
 * RLS) in the exact state a confirmed order has, and read their delivered quantities back.
 *
 *   const so = await insertConfirmedSalesOrder(tdb.db, co, [{ itemId: co.steel.id, qty: '10' }]);
 *   const state = await salesOrderState(tdb.db, so.id);   // { status, delivered: ['0.000'] }
 */
import { asc, eq, sql } from 'drizzle-orm';
import type { Db } from '../../../db/client.js';
import { salesOrderLines, salesOrders } from '../../../db/schema/index.js';
import type { SalesCompany } from '../sales-common/test-support.js';

export interface TestSalesOrder {
  id: string;
  number: string;
  /** Line ids in line order. */
  lineIds: string[];
}

let sequence = 0;

/**
 * A sales order of `co` for its MH customer (or `customerId`) with the given lines, in `status`
 * (default CONFIRMED, i.e. posted). Prices are fixed placeholders: a challan never reads them.
 */
export async function insertConfirmedSalesOrder(
  db: Db,
  co: SalesCompany,
  lines: readonly { itemId: string; qty: string }[],
  options: { customerId?: string; status?: string; number?: string | null } = {},
): Promise<TestSalesOrder> {
  sequence += 1;
  const number =
    options.number === undefined ? `SOR-1226-${String(sequence).padStart(4, '0')}` : options.number;
  const status = options.status ?? 'CONFIRMED';
  const [header] = await db
    .insert(salesOrders)
    .values({
      companyId: co.companyId,
      number,
      documentDate: '2026-12-01',
      status,
      customerId: options.customerId ?? co.customerMh.id,
      taxMode: 'INTRA',
      createdBy: co.userId,
      updatedBy: co.userId,
    })
    .returning({ id: salesOrders.id });
  if (!header) throw new Error('Sales order insert returned no row');
  const inserted = await db
    .insert(salesOrderLines)
    .values(
      lines.map((line, index) => ({
        companyId: co.companyId,
        documentId: header.id,
        lineNo: index + 1,
        itemId: line.itemId,
        qty: line.qty,
        enteredQty: line.qty,
        enteredUomId: sql`(select uom_id from items where id = ${line.itemId})`,
        uomFactor: '1',
        rate: '100',
        gstRate: '18',
        taxableAmount: '0',
        lineTotal: '0',
      })),
    )
    .returning({ id: salesOrderLines.id, lineNo: salesOrderLines.lineNo });
  const lineIds = inserted.sort((x, y) => x.lineNo - y.lineNo).map((line) => line.id);
  return { id: header.id, number: number ?? '', lineIds };
}

/** The SO's status and its lines' delivered qty (line order). */
export async function salesOrderState(
  db: Db,
  id: string,
): Promise<{ status: string; delivered: string[] }> {
  const [header] = await db
    .select({ status: salesOrders.status })
    .from(salesOrders)
    .where(eq(salesOrders.id, id));
  const lines = await db
    .select({ deliveredQty: salesOrderLines.deliveredQty })
    .from(salesOrderLines)
    .where(eq(salesOrderLines.documentId, id))
    .orderBy(asc(salesOrderLines.lineNo));
  return { status: header?.status ?? 'MISSING', delivered: lines.map((l) => l.deliveredQty) };
}
