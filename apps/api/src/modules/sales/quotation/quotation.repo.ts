/**
 * Quotation queries. Every function takes a `TenantTx` and ALSO filters by `t.companyId` (RLS is
 * the second net). Customer, payment term, CRM lead, items and units are joined with the
 * company condition stated in the join (foreign keys skip RLS), never through correlated
 * subqueries. The customer is an INNER join: a quotation always has a customer of its own company
 * (checked on save). The one exception is the `availableForOrder` filter (NOT EXISTS an order).
 */
import { and, asc, count, desc, eq, gte, lte, ne, notExists, sql, type SQL } from 'drizzle-orm';
import {
  customers,
  items,
  leads,
  paymentTerms,
  quotationLines,
  quotations,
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
import { CANCELLED } from '../../documents/document-state.js';
import type { QuotationOrder } from './quotation-editable.js';
import { lineUnitValuesOf, type LineUnitRow } from '../../documents/line-units.js';
import { enteredUomJoin, enteredUoms, lineUnitColumns } from '../../documents/line-units.repo.js';

// ---------- rows ----------

/** A quotation header as stored (+ customer, payment term, CRM lead). Decimals are text. */
export interface QuotationHeaderRow {
  id: string;
  number: string | null;
  documentDate: string;
  /** Guarded by `quotations_status_ck`. */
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
  validUntil: string | null;
  paymentTermId: string | null;
  paymentTermName: string | null;
  leadId: string | null;
  leadTitle: string | null;
  leadPersonName: string | null;
  /** Guarded by `quotations_tax_mode_ck`. */
  taxMode: string;
  taxableTotal: string;
  cgstTotal: string;
  sgstTotal: string;
  igstTotal: string;
  grandTotal: string;
}

export interface QuotationLineRow extends LineUnitRow {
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
}

/** What a save writes on the header (amounts computed by the service). */
export interface QuotationHeaderValues {
  customerId: string;
  documentDate: string;
  validUntil: string | null;
  paymentTermId: string | null;
  leadId: string | null;
  notes: string | null;
  taxMode: string;
  taxableTotal: string;
  cgstTotal: string;
  sgstTotal: string;
  igstTotal: string;
  grandTotal: string;
}

export type QuotationSort = 'number' | 'documentDate' | 'grandTotal';

export interface QuotationListQuery {
  page: number;
  pageSize: number;
  q?: string | undefined;
  sort?: QuotationSort | undefined;
  dir: 'asc' | 'desc';
  status?: string | undefined;
  customerId?: string | undefined;
  leadId?: string | undefined;
  /** Only SENT quotations without a sales order that is not cancelled. */
  availableForOrder?: 'true' | undefined;
  dateFrom?: string | undefined;
  dateTo?: string | undefined;
}
export type QuotationExportQuery = Omit<QuotationListQuery, 'page' | 'pageSize'>;

// ---------- reads ----------

const headerColumns = {
  id: quotations.id,
  number: quotations.number,
  documentDate: quotations.documentDate,
  status: quotations.status,
  notes: quotations.notes,
  createdAt: quotations.createdAt,
  updatedAt: quotations.updatedAt,
  postedAt: quotations.postedAt,
  cancelledAt: quotations.cancelledAt,
  customerId: quotations.customerId,
  customerCode: customers.code,
  customerName: customers.name,
  customerStateCode: customers.billingStateCode,
  validUntil: quotations.validUntil,
  paymentTermId: quotations.paymentTermId,
  paymentTermName: paymentTerms.name,
  leadId: quotations.leadId,
  leadTitle: leads.title,
  leadPersonName: leads.personName,
  taxMode: quotations.taxMode,
  taxableTotal: quotations.taxableTotal,
  cgstTotal: quotations.cgstTotal,
  sgstTotal: quotations.sgstTotal,
  igstTotal: quotations.igstTotal,
  grandTotal: quotations.grandTotal,
};

const inCompany = (t: TenantTx) => eq(quotations.companyId, t.companyId);
const sameCompanyCustomer = (t: TenantTx) =>
  and(eq(customers.id, quotations.customerId), eq(customers.companyId, t.companyId));
const sameCompanyPaymentTerm = (t: TenantTx) =>
  and(eq(paymentTerms.id, quotations.paymentTermId), eq(paymentTerms.companyId, t.companyId));
const sameCompanyLead = (t: TenantTx) =>
  and(eq(leads.id, quotations.leadId), eq(leads.companyId, t.companyId));

function selectHeaders(t: TenantTx) {
  return t.tx
    .select(headerColumns)
    .from(quotations)
    .innerJoin(customers, sameCompanyCustomer(t))
    .leftJoin(paymentTerms, sameCompanyPaymentTerm(t))
    .leftJoin(leads, sameCompanyLead(t));
}

const spec = listSpec<QuotationSort>({
  search: [quotations.number, customers.name],
  sort: {
    number: quotations.number,
    documentDate: quotations.documentDate,
    grandTotal: quotations.grandTotal,
  },
  defaultSort: 'documentDate',
  id: quotations.id,
  isActive: null,
});

/** SENT, and free for a new sales order (one quotation, one order; a cancelled one is ignored). */
function availableForOrder(t: TenantTx): SQL | undefined {
  const activeOrders = t.tx
    .select({ id: salesOrders.id })
    .from(salesOrders)
    .where(
      and(
        eq(salesOrders.companyId, t.companyId),
        eq(salesOrders.quotationId, quotations.id),
        ne(salesOrders.status, CANCELLED),
      ),
    );
  return and(eq(quotations.status, 'SENT'), notExists(activeOrders));
}

function listFilter(t: TenantTx, query: QuotationExportQuery): SQL | undefined {
  return and(
    inCompany(t),
    searchCondition(spec.search, query.q),
    query.status === undefined ? undefined : eq(quotations.status, query.status),
    query.customerId === undefined ? undefined : eq(quotations.customerId, query.customerId),
    query.leadId === undefined ? undefined : eq(quotations.leadId, query.leadId),
    query.availableForOrder === undefined ? undefined : availableForOrder(t),
    query.dateFrom === undefined ? undefined : gte(quotations.documentDate, query.dateFrom),
    query.dateTo === undefined ? undefined : lte(quotations.documentDate, query.dateTo),
  );
}

function pageOf(t: TenantTx, where: SQL | undefined, query: QuotationExportQuery) {
  return (limit: number, offset: number): Promise<QuotationHeaderRow[]> =>
    selectHeaders(t)
      .where(where)
      .orderBy(...listOrderBy(spec, query))
      .limit(limit)
      .offset(offset);
}

export function listQuotations(
  t: TenantTx,
  query: QuotationListQuery,
): Promise<ListPage<QuotationHeaderRow>> {
  const where = listFilter(t, query);
  return listPage(query, {
    rows: pageOf(t, where, query),
    // The search also matches the customer's name, so the count runs over the same join.
    count: async () => {
      const [row] = await t.tx
        .select({ total: count() })
        .from(quotations)
        .innerJoin(customers, sameCompanyCustomer(t))
        .where(where);
      return row?.total ?? 0;
    },
  });
}

/** Every row matching the list filters, in list order (export). */
export function allQuotations(
  t: TenantTx,
  query: QuotationExportQuery,
): Promise<QuotationHeaderRow[]> {
  return allRows(pageOf(t, listFilter(t, query), query));
}

/**
 * One quotation header of the company, or null. `forUpdate` locks the quotation row only, never
 * the customer, payment term or lead, and in a statement of its own BEFORE the joined read: after
 * waiting for an edit that changed the customer, a locking join would re-check the old customer
 * and drop the row.
 */
export async function findQuotation(
  t: TenantTx,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<QuotationHeaderRow | null> {
  const thisQuotation = and(inCompany(t), eq(quotations.id, id));
  if (options.forUpdate === true) {
    await t.tx.select({ id: quotations.id }).from(quotations).where(thisQuotation).for('update');
  }
  const [row] = await selectHeaders(t).where(thisQuotation);
  return row ?? null;
}

/**
 * Every sales order made from the quotation, whatever its status, newest first. A save runs it
 * AFTER locking the quotation: an order locks the quotation too before it is saved
 * (`lockQuotationForOrder`), so none can appear in between.
 */
export function findOrdersOfQuotation(t: TenantTx, quotationId: string): Promise<QuotationOrder[]> {
  return t.tx
    .select({ id: salesOrders.id, number: salesOrders.number, status: salesOrders.status })
    .from(salesOrders)
    .where(and(eq(salesOrders.companyId, t.companyId), eq(salesOrders.quotationId, quotationId)))
    .orderBy(desc(salesOrders.createdAt), desc(salesOrders.id));
}

/** The quotation's lines with their items and units, in line order. */
export function findQuotationLines(t: TenantTx, documentId: string): Promise<QuotationLineRow[]> {
  return t.tx
    .select({
      id: quotationLines.id,
      lineNo: quotationLines.lineNo,
      itemId: quotationLines.itemId,
      itemCode: items.code,
      itemName: items.name,
      uomCode: uoms.code,
      uomDecimals: uoms.decimals,
      ...lineUnitColumns(quotationLines),
      rate: quotationLines.rate,
      discountPct: quotationLines.discountPct,
      gstRate: quotationLines.gstRate,
      taxableAmount: quotationLines.taxableAmount,
      cgstAmount: quotationLines.cgstAmount,
      sgstAmount: quotationLines.sgstAmount,
      igstAmount: quotationLines.igstAmount,
      lineTotal: quotationLines.lineTotal,
    })
    .from(quotationLines)
    .innerJoin(items, and(eq(items.id, quotationLines.itemId), eq(items.companyId, t.companyId)))
    .innerJoin(uoms, and(eq(uoms.id, items.uomId), eq(uoms.companyId, t.companyId)))
    .innerJoin(enteredUoms, enteredUomJoin(t, quotationLines))
    .where(
      and(eq(quotationLines.companyId, t.companyId), eq(quotationLines.documentId, documentId)),
    )
    .orderBy(asc(quotationLines.lineNo));
}

/** A CRM lead as a quotation's checks see it: its reference display and its customer. */
export interface QuotationLeadReference {
  isActive: boolean;
  display: string;
  customerId: string | null;
  customerCode: string | null;
}

/** A CRM lead of the company by id (any stage), with its customer; or null. */
export async function findQuotationLeadReference(
  t: TenantTx,
  id: string,
): Promise<QuotationLeadReference | null> {
  const [row] = await t.tx
    .select({
      title: leads.title,
      personName: leads.personName,
      customerId: leads.customerId,
      customerCode: customers.code,
    })
    .from(leads)
    .leftJoin(
      customers,
      and(eq(customers.id, leads.customerId), eq(customers.companyId, t.companyId)),
    )
    .where(and(eq(leads.companyId, t.companyId), eq(leads.id, id)));
  // Leads have no Active / Inactive status here: any lead (deal) of the company may be linked.
  if (!row) return null;
  const { customerId, customerCode } = row;
  return { isActive: true, display: row.title ?? row.personName, customerId, customerCode };
}

// ---------- writes ----------

export async function insertQuotation(
  t: TenantTx,
  values: QuotationHeaderValues,
  userId: string,
): Promise<string> {
  const [row] = await t.tx
    .insert(quotations)
    .values({ ...values, companyId: t.companyId, createdBy: userId, updatedBy: userId })
    .returning({ id: quotations.id });
  if (!row) throw new Error('Quotation insert returned no row');
  return row.id;
}

export async function updateQuotationHeader(
  t: TenantTx,
  id: string,
  values: QuotationHeaderValues,
  userId: string,
): Promise<void> {
  const [row] = await t.tx
    .update(quotations)
    .set({ ...values, updatedBy: userId })
    .where(and(inCompany(t), eq(quotations.id, id)))
    .returning({ id: quotations.id });
  if (!row) throw new Error(`Quotation ${id} vanished inside its own transaction`);
}

/** Replaces every line of an editable quotation (line numbers 1…n in the given order). */
export async function replaceQuotationLines(
  t: TenantTx,
  documentId: string,
  lines: readonly PricedLine[],
): Promise<void> {
  await t.tx
    .delete(quotationLines)
    .where(
      and(eq(quotationLines.companyId, t.companyId), eq(quotationLines.documentId, documentId)),
    );
  if (lines.length === 0) return;
  await t.tx.insert(quotationLines).values(
    lines.map((line, index) => ({
      companyId: t.companyId,
      documentId,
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
    })),
  );
}

/** Deletes a draft (its lines go with it: `on delete cascade`). */
export async function deleteQuotationRow(t: TenantTx, id: string): Promise<void> {
  await t.tx.delete(quotations).where(and(inCompany(t), eq(quotations.id, id)));
}

// ---------- status changes ----------

export async function markQuotationSent(
  t: TenantTx,
  id: string,
  number: string,
  userId: string,
): Promise<void> {
  await t.tx
    .update(quotations)
    .set({
      number,
      status: 'SENT',
      postedAt: sql`now()`,
      postedBy: userId,
      updatedBy: userId,
    })
    .where(and(inCompany(t), eq(quotations.id, id)));
}

export async function markQuotationCancelled(
  t: TenantTx,
  id: string,
  userId: string,
): Promise<void> {
  await t.tx
    .update(quotations)
    .set({ status: 'CANCELLED', cancelledAt: sql`now()`, cancelledBy: userId, updatedBy: userId })
    .where(and(inCompany(t), eq(quotations.id, id)));
}
