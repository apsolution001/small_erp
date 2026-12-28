/**
 * Read-only lookups a sales invoice needs from other tables (payment term, sales order, challan
 * lines, quantities already invoiced) plus the row locks that make the post-time checks safe.
 * Every query filters by `t.companyId` (RLS is the second net), so another company's id simply is
 * "not found". The challan HEADERS are read and locked through `sales-common/
 * delivery-challan-reference.ts` (shared with the sales return).
 *
 * Lock order of an invoice save / post (the same everywhere, so two invoices never deadlock):
 * the invoice row (`FOR UPDATE`, edit / post) → the challan headers (`FOR SHARE`, id order, so a
 * challan cannot be cancelled underneath) → the sales order (`FOR SHARE`, so it cannot be edited or
 * cancelled underneath) → at post time the challan lines (`FOR UPDATE`, id
 * order, so two invoices billing the same line queue and the second sees the first one's qty; an
 * invoice and a sales return of one line queue the same way).
 */
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import {
  deliveryChallanLines,
  paymentTerms,
  salesInvoiceLines,
  salesInvoices,
  salesOrders,
} from '../../../db/schema/index.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';

export interface PaymentTermRef {
  id: string;
  name: string;
  days: number;
  isActive: boolean;
}

export interface SalesOrderRef {
  id: string;
  customerId: string;
  status: string;
  number: string | null;
}

export interface ChallanLineRef {
  id: string;
  deliveryChallanId: string;
  itemId: string;
  /** Delivered quantity (`numeric` text, 3 decimals). */
  qty: string;
  /** Taken back on POSTED sales returns (`numeric` text, 3 decimals). */
  returnedQty: string;
}

export async function findPaymentTermRef(t: TenantTx, id: string): Promise<PaymentTermRef | null> {
  const [row] = await t.tx
    .select({
      id: paymentTerms.id,
      name: paymentTerms.name,
      days: paymentTerms.days,
      isActive: paymentTerms.isActive,
    })
    .from(paymentTerms)
    .where(and(eq(paymentTerms.companyId, t.companyId), eq(paymentTerms.id, id)));
  return row ?? null;
}

/** The sales order of the company, locked `FOR SHARE` until the transaction ends; or null. */
export async function lockSalesOrderRef(t: TenantTx, id: string): Promise<SalesOrderRef | null> {
  const [row] = await t.tx
    .select({
      id: salesOrders.id,
      customerId: salesOrders.customerId,
      status: salesOrders.status,
      number: salesOrders.number,
    })
    .from(salesOrders)
    .where(and(eq(salesOrders.companyId, t.companyId), eq(salesOrders.id, id)))
    .for('share');
  return row ?? null;
}

/**
 * Challan lines by id, limited to the given challans (a line of another challan is "not found").
 * `lock` takes `FOR UPDATE` in id order (post time). A sales return post or cancel takes the same
 * lock before it moves `returned_qty`, so the quantity read here is the latest one.
 */
export async function findChallanLineRefs(
  t: TenantTx,
  lineIds: readonly string[],
  deliveryChallanIds: readonly string[],
  options: { lock?: boolean } = {},
): Promise<Map<string, ChallanLineRef>> {
  if (lineIds.length === 0 || deliveryChallanIds.length === 0) return new Map();
  const query = t.tx
    .select({
      id: deliveryChallanLines.id,
      deliveryChallanId: deliveryChallanLines.documentId,
      itemId: deliveryChallanLines.itemId,
      qty: deliveryChallanLines.qty,
      returnedQty: deliveryChallanLines.returnedQty,
    })
    .from(deliveryChallanLines)
    .where(
      and(
        eq(deliveryChallanLines.companyId, t.companyId),
        inArray(deliveryChallanLines.id, [...new Set(lineIds)]),
        inArray(deliveryChallanLines.documentId, [...new Set(deliveryChallanIds)]),
      ),
    )
    .orderBy(asc(deliveryChallanLines.id));
  const rows = options.lock === true ? await query.for('update') : await query;
  return new Map(rows.map((row) => [row.id, row]));
}

/**
 * Quantity already invoiced per challan line on POSTED invoices other than `exceptInvoiceId`
 * (`numeric` text). Drafts and cancelled invoices do not count. Run it AFTER locking the challan
 * lines, so it reads a snapshot taken once the lock is held (READ COMMITTED: each statement sees
 * the latest commits).
 */
export async function invoicedQtyByChallanLine(
  t: TenantTx,
  lineIds: readonly string[],
  exceptInvoiceId: string | null,
): Promise<Map<string, string>> {
  if (lineIds.length === 0) return new Map();
  const rows = await t.tx
    .select({
      deliveryChallanLineId: salesInvoiceLines.deliveryChallanLineId,
      qty: sql<string>`sum(${salesInvoiceLines.qty})::text`,
    })
    .from(salesInvoiceLines)
    .innerJoin(
      salesInvoices,
      and(
        eq(salesInvoices.id, salesInvoiceLines.documentId),
        eq(salesInvoices.companyId, t.companyId),
      ),
    )
    .where(
      and(
        eq(salesInvoiceLines.companyId, t.companyId),
        inArray(salesInvoiceLines.deliveryChallanLineId, [...new Set(lineIds)]),
        eq(salesInvoices.status, 'POSTED'),
        exceptInvoiceId === null ? undefined : ne(salesInvoices.id, exceptInvoiceId),
      ),
    )
    .groupBy(salesInvoiceLines.deliveryChallanLineId);
  return new Map(rows.map((row) => [row.deliveryChallanLineId, row.qty]));
}
