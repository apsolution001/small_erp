/**
 * Receipt queries (header + allocations), mirroring `payment.repo.ts`. Every function takes a
 * `TenantTx` and ALSO filters by `t.companyId` (RLS is the second net); joined rows (customer,
 * invoices) are limited to the same company, so a receipt can never show another company's names
 * or numbers.
 *
 * A list page reads its rows only (allocations are read for one receipt at a time: no N+1).
 */
import { and, asc, count, eq, gte, lte, sql, type SQL } from 'drizzle-orm';
import {
  allRows,
  listOrderBy,
  listPage,
  listSpec,
  listWhere,
  type ListPage,
} from '../../../core/list/list-page.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import {
  customers,
  receiptAllocations,
  receipts,
  salesInvoices,
} from '../../../db/schema/index.js';
import type { DocumentStatus, PaymentMode } from '../payment/payment.repo.js';

export type ReceiptAllocationTarget = 'INVOICE' | 'OPENING';
export type ReceiptSort = 'number' | 'documentDate' | 'amount';

/** Parsed `receiptListQuerySchema`. */
export interface ReceiptListQuery {
  page: number;
  pageSize: number;
  q?: string | undefined;
  sort?: ReceiptSort | undefined;
  dir: 'asc' | 'desc';
  dateFrom?: string | undefined;
  dateTo?: string | undefined;
  status?: DocumentStatus | undefined;
  customerId?: string | undefined;
  mode?: PaymentMode | undefined;
}

export type ReceiptExportQuery = Omit<ReceiptListQuery, 'page' | 'pageSize'>;

/** The header columns a draft save writes. */
export interface ReceiptHeaderValues {
  customerId: string;
  documentDate: string;
  mode: PaymentMode;
  referenceNo: string | null;
  referenceDate: string | null;
  amount: string;
  tdsAmount: string;
  allocatedTotal: string;
  onAccountAmount: string;
  notes: string | null;
}

export interface ReceiptAllocationValues {
  targetType: ReceiptAllocationTarget;
  salesInvoiceId: string | null;
  amount: string;
}

export interface ReceiptRow extends ReceiptHeaderValues {
  id: string;
  number: string | null;
  status: DocumentStatus;
  customerCode: string;
  customerName: string;
  createdAt: Date;
  updatedAt: Date;
  postedAt: Date | null;
  cancelledAt: Date | null;
}

export interface ReceiptAllocationRow extends ReceiptAllocationValues {
  id: string;
  lineNo: number;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  invoiceDueDate: string | null;
  invoiceGrandTotal: string | null;
}

const columns = {
  id: receipts.id,
  number: receipts.number,
  // `receipts_status_ck` / `receipts_mode_ck` keep these inside the fixed lists.
  status: sql<DocumentStatus>`${receipts.status}`,
  documentDate: receipts.documentDate,
  notes: receipts.notes,
  customerId: receipts.customerId,
  customerCode: customers.code,
  customerName: customers.name,
  mode: sql<PaymentMode>`${receipts.mode}`,
  referenceNo: receipts.referenceNo,
  referenceDate: receipts.referenceDate,
  amount: receipts.amount,
  tdsAmount: receipts.tdsAmount,
  allocatedTotal: receipts.allocatedTotal,
  onAccountAmount: receipts.onAccountAmount,
  createdAt: receipts.createdAt,
  updatedAt: receipts.updatedAt,
  postedAt: receipts.postedAt,
  cancelledAt: receipts.cancelledAt,
};

const spec = listSpec<ReceiptSort>({
  search: [receipts.number, receipts.referenceNo, customers.name],
  sort: {
    number: receipts.number,
    documentDate: receipts.documentDate,
    amount: receipts.amount,
  },
  defaultSort: 'documentDate',
  id: receipts.id,
  isActive: null,
});

const inCompany = (t: TenantTx) => eq(receipts.companyId, t.companyId);

const customerJoin = (t: TenantTx) =>
  and(eq(customers.id, receipts.customerId), eq(customers.companyId, t.companyId));

function selectReceipts(t: TenantTx) {
  return t.tx.select(columns).from(receipts).innerJoin(customers, customerJoin(t));
}

function filterWhere(t: TenantTx, query: ReceiptExportQuery): SQL | undefined {
  return listWhere(
    spec,
    { q: query.q, status: 'all' },
    inCompany(t),
    query.status === undefined ? undefined : eq(receipts.status, query.status),
    query.customerId === undefined ? undefined : eq(receipts.customerId, query.customerId),
    query.mode === undefined ? undefined : eq(receipts.mode, query.mode),
    query.dateFrom === undefined ? undefined : gte(receipts.documentDate, query.dateFrom),
    query.dateTo === undefined ? undefined : lte(receipts.documentDate, query.dateTo),
  );
}

export function listReceipts(t: TenantTx, query: ReceiptListQuery): Promise<ListPage<ReceiptRow>> {
  const where = filterWhere(t, query);
  return listPage(query, {
    rows: (limit, offset) =>
      selectReceipts(t)
        .where(where)
        .orderBy(...listOrderBy(spec, query))
        .limit(limit)
        .offset(offset),
    count: async () => {
      // The search may hit the customer name, so the count joins the customer too.
      const [row] = await t.tx
        .select({ total: count() })
        .from(receipts)
        .innerJoin(customers, customerJoin(t))
        .where(where);
      return row?.total ?? 0;
    },
  });
}

/** Every row matching the list filters, in list order (export). */
export function allReceipts(t: TenantTx, query: ReceiptExportQuery): Promise<ReceiptRow[]> {
  const where = filterWhere(t, query);
  return allRows((limit, offset) =>
    selectReceipts(t)
      .where(where)
      .orderBy(...listOrderBy(spec, query))
      .limit(limit)
      .offset(offset),
  );
}

/** One receipt, or null. `forUpdate` locks the receipt row only. */
export async function findReceipt(
  t: TenantTx,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<ReceiptRow | null> {
  const query = selectReceipts(t).where(and(inCompany(t), eq(receipts.id, id)));
  const [row] =
    options.forUpdate === true ? await query.for('update', { of: receipts }) : await query;
  return row ?? null;
}

/** The receipt's allocations in line order, with each invoice's number and amounts. */
export function receiptAllocationRows(
  t: TenantTx,
  receiptId: string,
): Promise<ReceiptAllocationRow[]> {
  return t.tx
    .select({
      id: receiptAllocations.id,
      lineNo: receiptAllocations.lineNo,
      targetType: sql<ReceiptAllocationTarget>`${receiptAllocations.targetType}`,
      salesInvoiceId: receiptAllocations.salesInvoiceId,
      amount: receiptAllocations.amount,
      invoiceNumber: salesInvoices.number,
      invoiceDate: salesInvoices.documentDate,
      invoiceDueDate: salesInvoices.dueDate,
      invoiceGrandTotal: salesInvoices.grandTotal,
    })
    .from(receiptAllocations)
    .leftJoin(
      salesInvoices,
      and(
        eq(salesInvoices.id, receiptAllocations.salesInvoiceId),
        eq(salesInvoices.companyId, t.companyId),
      ),
    )
    .where(
      and(
        eq(receiptAllocations.companyId, t.companyId),
        eq(receiptAllocations.receiptId, receiptId),
      ),
    )
    .orderBy(asc(receiptAllocations.lineNo));
}

export async function insertReceipt(
  t: TenantTx,
  values: ReceiptHeaderValues,
  userId: string,
): Promise<string> {
  const [row] = await t.tx
    .insert(receipts)
    .values({ ...values, companyId: t.companyId, createdBy: userId, updatedBy: userId })
    .returning({ id: receipts.id });
  if (!row) throw new Error('Receipt insert returned no row');
  return row.id;
}

export async function updateReceipt(
  t: TenantTx,
  id: string,
  values: ReceiptHeaderValues,
  userId: string,
): Promise<void> {
  const updated = await t.tx
    .update(receipts)
    .set({ ...values, updatedBy: userId })
    .where(and(inCompany(t), eq(receipts.id, id)))
    .returning({ id: receipts.id });
  if (updated.length === 0) throw new Error(`Receipt ${id} vanished inside its transaction`);
}

/** Replaces a draft's allocations (full input on every save). */
export async function replaceReceiptAllocations(
  t: TenantTx,
  receiptId: string,
  allocations: readonly ReceiptAllocationValues[],
): Promise<void> {
  await t.tx
    .delete(receiptAllocations)
    .where(
      and(
        eq(receiptAllocations.companyId, t.companyId),
        eq(receiptAllocations.receiptId, receiptId),
      ),
    );
  if (allocations.length === 0) return;
  await t.tx.insert(receiptAllocations).values(
    allocations.map((allocation, index) => ({
      ...allocation,
      companyId: t.companyId,
      receiptId,
      lineNo: index + 1,
    })),
  );
}

/** Deletes a draft (its allocations go with it: `ON DELETE CASCADE`). */
export async function deleteReceipt(t: TenantTx, id: string): Promise<void> {
  const deleted = await t.tx
    .delete(receipts)
    .where(and(inCompany(t), eq(receipts.id, id)))
    .returning({ id: receipts.id });
  if (deleted.length === 0) throw new Error(`Receipt ${id} vanished inside its transaction`);
}

export async function markReceiptPosted(
  t: TenantTx,
  id: string,
  number: string,
  userId: string,
): Promise<void> {
  const updated = await t.tx
    .update(receipts)
    .set({ status: 'POSTED', number, postedAt: new Date(), postedBy: userId, updatedBy: userId })
    .where(and(inCompany(t), eq(receipts.id, id), eq(receipts.status, 'DRAFT')))
    .returning({ id: receipts.id });
  if (updated.length === 0) throw new Error(`Receipt ${id} is no longer a draft`);
}

export async function markReceiptCancelled(t: TenantTx, id: string, userId: string): Promise<void> {
  const updated = await t.tx
    .update(receipts)
    .set({ status: 'CANCELLED', cancelledAt: new Date(), cancelledBy: userId, updatedBy: userId })
    .where(and(inCompany(t), eq(receipts.id, id), eq(receipts.status, 'POSTED')))
    .returning({ id: receipts.id });
  if (updated.length === 0) throw new Error(`Receipt ${id} is no longer posted`);
}
