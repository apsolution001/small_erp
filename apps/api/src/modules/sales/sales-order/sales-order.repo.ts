/**
 * Sales order queries. Every function takes a `TenantTx` and ALSO filters by `t.companyId` (RLS is
 * the second net). Customer, payment term, quotation, items and units are joined with the company
 * condition stated in the join (foreign keys skip RLS), never through correlated subqueries. The
 * customer is an INNER join: a sales order always has a customer of its own company (checked on
 * save).
 *
 * Delivered quantities are written ONLY by `sales-common/sales-order-delivery.ts` (delivery
 * challans); this file never changes `delivered_qty` or a delivered status.
 */
import { and, asc, count, eq, gte, lte, sql, type SQL } from 'drizzle-orm';
import {
  customers,
  items,
  paymentTerms,
  quotationLines,
  quotations,
  salesOrderLines,
  salesOrders,
  uoms,
} from '../../../db/schema/index.js';
import {
  allRows,
  listOrderBy,
  listPage,
  listSpec,
  searchCondition,
  type ListPage,
} from '../../../core/list/list-page.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import type { PricedLine } from '../../documents/document-lines.js';

// ---------- rows ----------

/** A sales order header as stored (+ customer, payment term, quotation). Decimals are text. */
export interface SalesOrderHeaderRow {
  id: string;
  number: string | null;
  documentDate: string;
  /** Guarded by `sales_orders_status_ck`. */
  status: string;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
  postedAt: Date | null;
  cancelledAt: Date | null;
  customerId: string;
  customerCode: string;
  customerName: string;
  /** The customer's BILLING state (decides the GST split). */
  customerStateCode: string;
  quotationId: string | null;
  quotationNumber: string | null;
  customerPoNo: string | null;
  customerPoDate: string | null;
  expectedDeliveryDate: string | null;
  paymentTermId: string | null;
  paymentTermName: string | null;
  /** Guarded by `sales_orders_tax_mode_ck`. */
  taxMode: string;
  taxableTotal: string;
  cgstTotal: string;
  sgstTotal: string;
  igstTotal: string;
  grandTotal: string;
}

export interface SalesOrderLineRow {
  id: string;
  lineNo: number;
  itemId: string;
  itemCode: string;
  itemName: string;
  uomCode: string;
  uomDecimals: number;
  qty: string;
  deliveredQty: string;
  quotationLineId: string | null;
  rate: string;
  discountPct: string;
  gstRate: string;
  taxableAmount: string;
  cgstAmount: string;
  sgstAmount: string;
  igstAmount: string;
  lineTotal: string;
}

/** What a draft save writes on the header (amounts computed by the service). */
export interface SalesOrderHeaderValues {
  customerId: string;
  quotationId: string | null;
  documentDate: string;
  customerPoNo: string | null;
  customerPoDate: string | null;
  expectedDeliveryDate: string | null;
  paymentTermId: string | null;
  notes: string | null;
  taxMode: string;
  taxableTotal: string;
  cgstTotal: string;
  sgstTotal: string;
  igstTotal: string;
  grandTotal: string;
}

/** A priced line as a draft save writes it (+ its optional quotation line). */
export type SalesOrderLineValues = PricedLine & { quotationLineId: string | null };

export type SalesOrderSort = 'number' | 'documentDate' | 'grandTotal';

export interface SalesOrderListQuery {
  page: number;
  pageSize: number;
  q?: string | undefined;
  sort?: SalesOrderSort | undefined;
  dir: 'asc' | 'desc';
  status?: string | undefined;
  customerId?: string | undefined;
  quotationId?: string | undefined;
  dateFrom?: string | undefined;
  dateTo?: string | undefined;
}
export type SalesOrderExportQuery = Omit<SalesOrderListQuery, 'page' | 'pageSize'>;

// ---------- reads ----------

const headerColumns = {
  id: salesOrders.id,
  number: salesOrders.number,
  documentDate: salesOrders.documentDate,
  status: salesOrders.status,
  notes: salesOrders.notes,
  createdAt: salesOrders.createdAt,
  updatedAt: salesOrders.updatedAt,
  postedAt: salesOrders.postedAt,
  cancelledAt: salesOrders.cancelledAt,
  customerId: salesOrders.customerId,
  customerCode: customers.code,
  customerName: customers.name,
  customerStateCode: customers.billingStateCode,
  quotationId: salesOrders.quotationId,
  quotationNumber: quotations.number,
  customerPoNo: salesOrders.customerPoNo,
  customerPoDate: salesOrders.customerPoDate,
  expectedDeliveryDate: salesOrders.expectedDeliveryDate,
  paymentTermId: salesOrders.paymentTermId,
  paymentTermName: paymentTerms.name,
  taxMode: salesOrders.taxMode,
  taxableTotal: salesOrders.taxableTotal,
  cgstTotal: salesOrders.cgstTotal,
  sgstTotal: salesOrders.sgstTotal,
  igstTotal: salesOrders.igstTotal,
  grandTotal: salesOrders.grandTotal,
};

const inCompany = (t: TenantTx) => eq(salesOrders.companyId, t.companyId);
const sameCompanyCustomer = (t: TenantTx) =>
  and(eq(customers.id, salesOrders.customerId), eq(customers.companyId, t.companyId));
const sameCompanyPaymentTerm = (t: TenantTx) =>
  and(eq(paymentTerms.id, salesOrders.paymentTermId), eq(paymentTerms.companyId, t.companyId));
const sameCompanyQuotation = (t: TenantTx) =>
  and(eq(quotations.id, salesOrders.quotationId), eq(quotations.companyId, t.companyId));

function selectHeaders(t: TenantTx) {
  return t.tx
    .select(headerColumns)
    .from(salesOrders)
    .innerJoin(customers, sameCompanyCustomer(t))
    .leftJoin(paymentTerms, sameCompanyPaymentTerm(t))
    .leftJoin(quotations, sameCompanyQuotation(t));
}

const spec = listSpec<SalesOrderSort>({
  // Only trigram-indexed columns are searched (`sales_orders_number_trgm_idx`, customer name).
  search: [salesOrders.number, customers.name],
  sort: {
    number: salesOrders.number,
    documentDate: salesOrders.documentDate,
    grandTotal: salesOrders.grandTotal,
  },
  defaultSort: 'documentDate',
  id: salesOrders.id,
  isActive: null,
});

function listFilter(t: TenantTx, query: SalesOrderExportQuery): SQL | undefined {
  return and(
    inCompany(t),
    searchCondition(spec.search, query.q),
    query.status === undefined ? undefined : eq(salesOrders.status, query.status),
    query.customerId === undefined ? undefined : eq(salesOrders.customerId, query.customerId),
    query.quotationId === undefined ? undefined : eq(salesOrders.quotationId, query.quotationId),
    query.dateFrom === undefined ? undefined : gte(salesOrders.documentDate, query.dateFrom),
    query.dateTo === undefined ? undefined : lte(salesOrders.documentDate, query.dateTo),
  );
}

function pageOf(t: TenantTx, where: SQL | undefined, query: SalesOrderExportQuery) {
  return (limit: number, offset: number): Promise<SalesOrderHeaderRow[]> =>
    selectHeaders(t)
      .where(where)
      .orderBy(...listOrderBy(spec, query))
      .limit(limit)
      .offset(offset);
}

export function listSalesOrders(
  t: TenantTx,
  query: SalesOrderListQuery,
): Promise<ListPage<SalesOrderHeaderRow>> {
  const where = listFilter(t, query);
  return listPage(query, {
    rows: pageOf(t, where, query),
    // The search also matches the customer's name, so the count runs over the same join.
    count: async () => {
      const [row] = await t.tx
        .select({ total: count() })
        .from(salesOrders)
        .innerJoin(customers, sameCompanyCustomer(t))
        .where(where);
      return row?.total ?? 0;
    },
  });
}

/** Every row matching the list filters, in list order (export). */
export function allSalesOrders(
  t: TenantTx,
  query: SalesOrderExportQuery,
): Promise<SalesOrderHeaderRow[]> {
  return allRows(pageOf(t, listFilter(t, query), query));
}

/**
 * One sales order header of the company, or null. `forUpdate` locks the sales order row only
 * (`FOR UPDATE OF sales_orders`), never the joined customer, payment term or quotation. It is the
 * same row lock a delivery challan takes (`sales-order-delivery.ts`), so edit / post / cancel of
 * the order and a challan's delivery queue on it.
 */
export async function findSalesOrder(
  t: TenantTx,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<SalesOrderHeaderRow | null> {
  const query = selectHeaders(t).where(and(inCompany(t), eq(salesOrders.id, id)));
  const [row] =
    options.forUpdate === true ? await query.for('update', { of: salesOrders }) : await query;
  return row ?? null;
}

/** The order's lines with their items, units and delivered quantities, in line order. */
export function findSalesOrderLines(t: TenantTx, documentId: string): Promise<SalesOrderLineRow[]> {
  return t.tx
    .select({
      id: salesOrderLines.id,
      lineNo: salesOrderLines.lineNo,
      itemId: salesOrderLines.itemId,
      itemCode: items.code,
      itemName: items.name,
      uomCode: uoms.code,
      uomDecimals: uoms.decimals,
      qty: salesOrderLines.qty,
      deliveredQty: salesOrderLines.deliveredQty,
      quotationLineId: salesOrderLines.quotationLineId,
      rate: salesOrderLines.rate,
      discountPct: salesOrderLines.discountPct,
      gstRate: salesOrderLines.gstRate,
      taxableAmount: salesOrderLines.taxableAmount,
      cgstAmount: salesOrderLines.cgstAmount,
      sgstAmount: salesOrderLines.sgstAmount,
      igstAmount: salesOrderLines.igstAmount,
      lineTotal: salesOrderLines.lineTotal,
    })
    .from(salesOrderLines)
    .innerJoin(items, and(eq(items.id, salesOrderLines.itemId), eq(items.companyId, t.companyId)))
    .innerJoin(uoms, and(eq(uoms.id, items.uomId), eq(uoms.companyId, t.companyId)))
    .where(
      and(eq(salesOrderLines.companyId, t.companyId), eq(salesOrderLines.documentId, documentId)),
    )
    .orderBy(asc(salesOrderLines.lineNo));
}

// ---------- the linked quotation ----------

/** A quotation as a sales order refers to it. */
export interface QuotationForOrder {
  id: string;
  /** Null while DRAFT. */
  number: string | null;
  /** `DRAFT` | `SENT` | `CANCELLED`. */
  status: string;
  customerId: string;
  customerName: string;
}

/**
 * The quotation of the company, locked `FOR SHARE` until the transaction ends; null when not
 * found. A quotation's cancel locks its row `FOR UPDATE`, so it can't slip between this check
 * (status SENT) and the order's own write; any number of orders of one quotation proceed side by
 * side.
 */
export async function lockQuotationForOrder(
  t: TenantTx,
  id: string,
): Promise<QuotationForOrder | null> {
  const [row] = await t.tx
    .select({
      id: quotations.id,
      number: quotations.number,
      status: quotations.status,
      customerId: quotations.customerId,
      customerName: customers.name,
    })
    .from(quotations)
    .innerJoin(
      customers,
      and(eq(customers.id, quotations.customerId), eq(customers.companyId, t.companyId)),
    )
    .where(and(eq(quotations.companyId, t.companyId), eq(quotations.id, id)))
    .for('share', { of: quotations });
  return row ?? null;
}

/** The quotation's lines (id → item), to check a sales order line's `quotationLineId`. */
export async function findQuotationLineItems(
  t: TenantTx,
  quotationId: string,
): Promise<Map<string, { itemId: string; itemCode: string }>> {
  const rows = await t.tx
    .select({ id: quotationLines.id, itemId: quotationLines.itemId, itemCode: items.code })
    .from(quotationLines)
    .innerJoin(items, and(eq(items.id, quotationLines.itemId), eq(items.companyId, t.companyId)))
    .where(
      and(eq(quotationLines.companyId, t.companyId), eq(quotationLines.documentId, quotationId)),
    );
  return new Map(rows.map((row) => [row.id, { itemId: row.itemId, itemCode: row.itemCode }]));
}

// ---------- draft writes ----------

export async function insertSalesOrder(
  t: TenantTx,
  values: SalesOrderHeaderValues,
  userId: string,
): Promise<string> {
  const [row] = await t.tx
    .insert(salesOrders)
    .values({ ...values, companyId: t.companyId, createdBy: userId, updatedBy: userId })
    .returning({ id: salesOrders.id });
  if (!row) throw new Error('Sales order insert returned no row');
  return row.id;
}

export async function updateSalesOrderHeader(
  t: TenantTx,
  id: string,
  values: SalesOrderHeaderValues,
  userId: string,
): Promise<void> {
  const [row] = await t.tx
    .update(salesOrders)
    .set({ ...values, updatedBy: userId })
    .where(and(inCompany(t), eq(salesOrders.id, id)))
    .returning({ id: salesOrders.id });
  if (!row) throw new Error(`Sales order ${id} vanished inside its own transaction`);
}

/** Replaces every line of a draft (line numbers 1…n in the given order, nothing delivered). */
export async function replaceSalesOrderLines(
  t: TenantTx,
  documentId: string,
  lines: readonly SalesOrderLineValues[],
): Promise<void> {
  await t.tx
    .delete(salesOrderLines)
    .where(
      and(eq(salesOrderLines.companyId, t.companyId), eq(salesOrderLines.documentId, documentId)),
    );
  if (lines.length === 0) return;
  await t.tx.insert(salesOrderLines).values(
    lines.map((line, index) => ({
      companyId: t.companyId,
      documentId,
      lineNo: index + 1,
      itemId: line.itemId,
      quotationLineId: line.quotationLineId,
      qty: line.qty,
      rate: line.rate,
      discountPct: line.discountPct,
      gstRate: String(line.gstRate),
      taxableAmount: line.taxableAmount,
      cgstAmount: line.cgstAmount,
      sgstAmount: line.sgstAmount,
      igstAmount: line.igstAmount,
      lineTotal: line.lineTotal,
    })),
  );
}

/** Deletes a draft (its lines go with it: `on delete cascade`). */
export async function deleteSalesOrderRow(t: TenantTx, id: string): Promise<void> {
  await t.tx.delete(salesOrders).where(and(inCompany(t), eq(salesOrders.id, id)));
}

// ---------- status changes ----------

export async function markSalesOrderConfirmed(
  t: TenantTx,
  id: string,
  number: string,
  userId: string,
): Promise<void> {
  await t.tx
    .update(salesOrders)
    .set({
      number,
      status: 'CONFIRMED',
      postedAt: sql`now()`,
      postedBy: userId,
      updatedBy: userId,
    })
    .where(and(inCompany(t), eq(salesOrders.id, id)));
}

export async function markSalesOrderCancelled(
  t: TenantTx,
  id: string,
  userId: string,
): Promise<void> {
  await t.tx
    .update(salesOrders)
    .set({ status: 'CANCELLED', cancelledAt: sql`now()`, cancelledBy: userId, updatedBy: userId })
    .where(and(inCompany(t), eq(salesOrders.id, id)));
}
