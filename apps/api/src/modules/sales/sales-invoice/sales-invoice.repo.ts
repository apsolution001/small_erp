/**
 * Sales invoice queries. Every function takes a `TenantTx` and ALSO filters by `t.companyId` (RLS
 * is the second net). Customer, sales order, payment term, challans, items and units are joined
 * with the company condition stated in the join (foreign keys skip RLS). The customer is an INNER
 * join: an invoice always has a customer of its own company (checked on save).
 *
 * A list page reads its rows, then the challans of those invoices in ONE query (no N+1).
 */
import { and, asc, count, eq, gte, inArray, lte, sql, type SQL } from 'drizzle-orm';
import {
  customers,
  deliveryChallans,
  items,
  paymentTerms,
  salesInvoiceDeliveryChallans,
  salesInvoiceLines,
  salesInvoices,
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
import { lineUnitValuesOf, type LineUnitRow } from '../../documents/line-units.js';
import { enteredUomJoin, enteredUoms, lineUnitColumns } from '../../documents/line-units.repo.js';

// ---------- rows ----------

/** What a draft save writes on the header (amounts computed by the rules). */
export interface InvoiceHeaderValues {
  customerId: string;
  salesOrderId: string | null;
  documentDate: string;
  dueDate: string | null;
  paymentTermId: string | null;
  notes: string | null;
  taxMode: string;
  taxableTotal: string;
  cgstTotal: string;
  sgstTotal: string;
  igstTotal: string;
  grandTotal: string;
}

export type InvoiceLineValues = PricedLine & { deliveryChallanLineId: string };

/** An invoice header as stored (+ customer, sales order, payment term). Decimals are text. */
export interface InvoiceHeaderRow extends InvoiceHeaderValues {
  id: string;
  number: string | null;
  /** Guarded by `sales_invoices_status_ck`. */
  status: string;
  createdAt: Date;
  updatedAt: Date;
  postedAt: Date | null;
  cancelledAt: Date | null;
  customerCode: string;
  customerName: string;
  /** The customer's BILLING state (decides the GST split). */
  customerStateCode: string;
  salesOrderNumber: string | null;
  paymentTermName: string | null;
  /** Settled by posted receipts (accounts/receipt); never written by an invoice save. */
  paidAmount: string;
}

export interface InvoiceLineRow extends LineUnitRow {
  id: string;
  lineNo: number;
  itemId: string;
  itemCode: string;
  itemName: string;
  uomCode: string;
  uomDecimals: number;
  rate: string;
  discountPct: string;
  gstRate: string;
  taxableAmount: string;
  cgstAmount: string;
  sgstAmount: string;
  igstAmount: string;
  lineTotal: string;
  deliveryChallanLineId: string;
}

export interface ChallanLink {
  id: string;
  number: string;
}

export type InvoiceSort = 'number' | 'documentDate' | 'dueDate' | 'grandTotal';

/** Parsed `salesInvoiceListQuerySchema`. */
export interface InvoiceListQuery {
  page: number;
  pageSize: number;
  q?: string | undefined;
  sort?: InvoiceSort | undefined;
  dir: 'asc' | 'desc';
  status?: string | undefined;
  customerId?: string | undefined;
  dateFrom?: string | undefined;
  dateTo?: string | undefined;
}
export type InvoiceExportQuery = Omit<InvoiceListQuery, 'page' | 'pageSize'>;

// ---------- reads ----------

const headerColumns = {
  id: salesInvoices.id,
  number: salesInvoices.number,
  documentDate: salesInvoices.documentDate,
  status: salesInvoices.status,
  notes: salesInvoices.notes,
  createdAt: salesInvoices.createdAt,
  updatedAt: salesInvoices.updatedAt,
  postedAt: salesInvoices.postedAt,
  cancelledAt: salesInvoices.cancelledAt,
  customerId: salesInvoices.customerId,
  customerCode: customers.code,
  customerName: customers.name,
  customerStateCode: customers.billingStateCode,
  salesOrderId: salesInvoices.salesOrderId,
  salesOrderNumber: salesOrders.number,
  dueDate: salesInvoices.dueDate,
  paymentTermId: salesInvoices.paymentTermId,
  paymentTermName: paymentTerms.name,
  taxMode: salesInvoices.taxMode,
  taxableTotal: salesInvoices.taxableTotal,
  cgstTotal: salesInvoices.cgstTotal,
  sgstTotal: salesInvoices.sgstTotal,
  igstTotal: salesInvoices.igstTotal,
  grandTotal: salesInvoices.grandTotal,
  paidAmount: salesInvoices.paidAmount,
};

const inCompany = (t: TenantTx) => eq(salesInvoices.companyId, t.companyId);
const sameCompanyCustomer = (t: TenantTx) =>
  and(eq(customers.id, salesInvoices.customerId), eq(customers.companyId, t.companyId));

function selectHeaders(t: TenantTx) {
  return t.tx
    .select(headerColumns)
    .from(salesInvoices)
    .innerJoin(customers, sameCompanyCustomer(t))
    .leftJoin(
      salesOrders,
      and(eq(salesOrders.id, salesInvoices.salesOrderId), eq(salesOrders.companyId, t.companyId)),
    )
    .leftJoin(
      paymentTerms,
      and(
        eq(paymentTerms.id, salesInvoices.paymentTermId),
        eq(paymentTerms.companyId, t.companyId),
      ),
    );
}

const spec = listSpec<InvoiceSort>({
  search: [salesInvoices.number, customers.name],
  sort: {
    number: salesInvoices.number,
    documentDate: salesInvoices.documentDate,
    dueDate: salesInvoices.dueDate,
    grandTotal: salesInvoices.grandTotal,
  },
  defaultSort: 'documentDate',
  id: salesInvoices.id,
  isActive: null,
});

function listFilter(t: TenantTx, query: InvoiceExportQuery): SQL | undefined {
  return and(
    inCompany(t),
    searchCondition(spec.search, query.q),
    query.status === undefined ? undefined : eq(salesInvoices.status, query.status),
    query.customerId === undefined ? undefined : eq(salesInvoices.customerId, query.customerId),
    query.dateFrom === undefined ? undefined : gte(salesInvoices.documentDate, query.dateFrom),
    query.dateTo === undefined ? undefined : lte(salesInvoices.documentDate, query.dateTo),
  );
}

function pageOf(t: TenantTx, where: SQL | undefined, query: InvoiceExportQuery) {
  return (limit: number, offset: number): Promise<InvoiceHeaderRow[]> =>
    selectHeaders(t)
      .where(where)
      .orderBy(...listOrderBy(spec, query))
      .limit(limit)
      .offset(offset);
}

export function listInvoices(
  t: TenantTx,
  query: InvoiceListQuery,
): Promise<ListPage<InvoiceHeaderRow>> {
  const where = listFilter(t, query);
  return listPage(query, {
    rows: pageOf(t, where, query),
    // The search also matches the customer's name, so the count runs over the same join.
    count: async () => {
      const [row] = await t.tx
        .select({ total: count() })
        .from(salesInvoices)
        .innerJoin(customers, sameCompanyCustomer(t))
        .where(where);
      return row?.total ?? 0;
    },
  });
}

/** Every row matching the list filters, in list order (export). */
export function allInvoices(t: TenantTx, query: InvoiceExportQuery): Promise<InvoiceHeaderRow[]> {
  return allRows(pageOf(t, listFilter(t, query), query));
}

/**
 * One invoice header of the company, or null. `forUpdate` locks the invoice row only
 * (`FOR UPDATE OF sales_invoices`), never the joined customer, order or payment term.
 */
export async function findInvoice(
  t: TenantTx,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<InvoiceHeaderRow | null> {
  const query = selectHeaders(t).where(and(inCompany(t), eq(salesInvoices.id, id)));
  const [row] =
    options.forUpdate === true ? await query.for('update', { of: salesInvoices }) : await query;
  return row ?? null;
}

/** The invoice's lines with their items and units, in line order. */
export function findInvoiceLines(t: TenantTx, documentId: string): Promise<InvoiceLineRow[]> {
  return t.tx
    .select({
      id: salesInvoiceLines.id,
      lineNo: salesInvoiceLines.lineNo,
      itemId: salesInvoiceLines.itemId,
      itemCode: items.code,
      itemName: items.name,
      uomCode: uoms.code,
      uomDecimals: uoms.decimals,
      ...lineUnitColumns(salesInvoiceLines),
      rate: salesInvoiceLines.rate,
      discountPct: salesInvoiceLines.discountPct,
      gstRate: salesInvoiceLines.gstRate,
      taxableAmount: salesInvoiceLines.taxableAmount,
      cgstAmount: salesInvoiceLines.cgstAmount,
      sgstAmount: salesInvoiceLines.sgstAmount,
      igstAmount: salesInvoiceLines.igstAmount,
      lineTotal: salesInvoiceLines.lineTotal,
      deliveryChallanLineId: salesInvoiceLines.deliveryChallanLineId,
    })
    .from(salesInvoiceLines)
    .innerJoin(items, and(eq(items.id, salesInvoiceLines.itemId), eq(items.companyId, t.companyId)))
    .innerJoin(uoms, and(eq(uoms.id, items.uomId), eq(uoms.companyId, t.companyId)))
    .innerJoin(enteredUoms, enteredUomJoin(t, salesInvoiceLines))
    .where(
      and(
        eq(salesInvoiceLines.companyId, t.companyId),
        eq(salesInvoiceLines.documentId, documentId),
      ),
    )
    .orderBy(asc(salesInvoiceLines.lineNo));
}

/** The challans linked to each invoice (by challan number), for a page of invoices in one query. */
export async function invoiceChallans(
  t: TenantTx,
  invoiceIds: readonly string[],
): Promise<Map<string, ChallanLink[]>> {
  const links = new Map<string, ChallanLink[]>();
  if (invoiceIds.length === 0) return links;
  const rows = await t.tx
    .select({
      invoiceId: salesInvoiceDeliveryChallans.salesInvoiceId,
      id: deliveryChallans.id,
      // Only posted challans are linked, and a posted document keeps its number.
      number: sql<string>`coalesce(${deliveryChallans.number}, '')`,
    })
    .from(salesInvoiceDeliveryChallans)
    .innerJoin(
      deliveryChallans,
      and(
        eq(deliveryChallans.id, salesInvoiceDeliveryChallans.deliveryChallanId),
        eq(deliveryChallans.companyId, t.companyId),
      ),
    )
    .where(
      and(
        eq(salesInvoiceDeliveryChallans.companyId, t.companyId),
        inArray(salesInvoiceDeliveryChallans.salesInvoiceId, [...invoiceIds]),
      ),
    )
    .orderBy(asc(deliveryChallans.number), asc(deliveryChallans.id));
  for (const row of rows) {
    const list = links.get(row.invoiceId) ?? [];
    list.push({ id: row.id, number: row.number });
    links.set(row.invoiceId, list);
  }
  return links;
}

// ---------- draft writes ----------

export async function insertInvoice(
  t: TenantTx,
  values: InvoiceHeaderValues,
  userId: string,
): Promise<string> {
  const [row] = await t.tx
    .insert(salesInvoices)
    .values({ ...values, companyId: t.companyId, createdBy: userId, updatedBy: userId })
    .returning({ id: salesInvoices.id });
  if (!row) throw new Error('Sales invoice insert returned no row');
  return row.id;
}

export async function updateInvoiceHeader(
  t: TenantTx,
  id: string,
  values: InvoiceHeaderValues,
  userId: string,
): Promise<void> {
  const [row] = await t.tx
    .update(salesInvoices)
    .set({ ...values, updatedBy: userId })
    .where(and(inCompany(t), eq(salesInvoices.id, id)))
    .returning({ id: salesInvoices.id });
  if (!row) throw new Error(`Sales invoice ${id} vanished inside its own transaction`);
}

/** Replaces a draft's lines (line numbers 1…n) and challan links (full input on every save). */
export async function replaceInvoiceContent(
  t: TenantTx,
  invoiceId: string,
  lines: readonly InvoiceLineValues[],
  deliveryChallanIds: readonly string[],
): Promise<void> {
  await t.tx
    .delete(salesInvoiceLines)
    .where(
      and(
        eq(salesInvoiceLines.companyId, t.companyId),
        eq(salesInvoiceLines.documentId, invoiceId),
      ),
    );
  await t.tx
    .delete(salesInvoiceDeliveryChallans)
    .where(
      and(
        eq(salesInvoiceDeliveryChallans.companyId, t.companyId),
        eq(salesInvoiceDeliveryChallans.salesInvoiceId, invoiceId),
      ),
    );
  if (lines.length > 0) {
    await t.tx.insert(salesInvoiceLines).values(
      lines.map((line, index) => ({
        companyId: t.companyId,
        documentId: invoiceId,
        lineNo: index + 1,
        itemId: line.itemId,
        ...lineUnitValuesOf(line),
        rate: line.rate,
        discountPct: line.discountPct,
        gstRate: String(line.gstRate),
        taxableAmount: line.taxableAmount,
        cgstAmount: line.cgstAmount,
        sgstAmount: line.sgstAmount,
        igstAmount: line.igstAmount,
        lineTotal: line.lineTotal,
        deliveryChallanLineId: line.deliveryChallanLineId,
      })),
    );
  }
  if (deliveryChallanIds.length > 0) {
    await t.tx.insert(salesInvoiceDeliveryChallans).values(
      deliveryChallanIds.map((deliveryChallanId) => ({
        companyId: t.companyId,
        salesInvoiceId: invoiceId,
        deliveryChallanId,
      })),
    );
  }
}

/** Deletes a draft (its lines and challan links go with it: `ON DELETE CASCADE`). */
export async function deleteInvoiceRow(t: TenantTx, id: string): Promise<void> {
  const deleted = await t.tx
    .delete(salesInvoices)
    .where(and(inCompany(t), eq(salesInvoices.id, id)))
    .returning({ id: salesInvoices.id });
  if (deleted.length === 0) throw new Error(`Sales invoice ${id} vanished inside its transaction`);
}

// ---------- status changes (the caller holds the row lock and checked the status) ----------

export async function markInvoicePosted(
  t: TenantTx,
  id: string,
  number: string,
  userId: string,
): Promise<void> {
  const updated = await t.tx
    .update(salesInvoices)
    .set({ status: 'POSTED', number, postedAt: sql`now()`, postedBy: userId, updatedBy: userId })
    .where(and(inCompany(t), eq(salesInvoices.id, id), eq(salesInvoices.status, 'DRAFT')))
    .returning({ id: salesInvoices.id });
  if (updated.length === 0) throw new Error(`Sales invoice ${id} is no longer a draft`);
}

export async function markInvoiceCancelled(t: TenantTx, id: string, userId: string): Promise<void> {
  const updated = await t.tx
    .update(salesInvoices)
    .set({ status: 'CANCELLED', cancelledAt: sql`now()`, cancelledBy: userId, updatedBy: userId })
    .where(and(inCompany(t), eq(salesInvoices.id, id), eq(salesInvoices.status, 'POSTED')))
    .returning({ id: salesInvoices.id });
  if (updated.length === 0) throw new Error(`Sales invoice ${id} is no longer posted`);
}
