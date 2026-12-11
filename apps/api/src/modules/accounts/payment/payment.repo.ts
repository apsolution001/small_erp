/**
 * Payment queries (header + allocations). Every function takes a `TenantTx` and ALSO filters by
 * `t.companyId` (RLS is the second net); joined rows (supplier, bills) are limited to the same
 * company, so a payment can never show another company's names or numbers.
 *
 * A list page reads its rows only (allocations are read for one payment at a time: no N+1).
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
  paymentAllocations,
  payments,
  purchaseBills,
  suppliers,
} from '../../../db/schema/index.js';

export type DocumentStatus = 'DRAFT' | 'POSTED' | 'CANCELLED';
export type PaymentMode = 'CASH' | 'BANK' | 'UPI' | 'CHEQUE';
export type AllocationTarget = 'BILL' | 'OPENING';
export type PaymentSort = 'number' | 'documentDate' | 'amount';

/** Parsed `paymentListQuerySchema`. */
export interface PaymentListQuery {
  page: number;
  pageSize: number;
  q?: string | undefined;
  sort?: PaymentSort | undefined;
  dir: 'asc' | 'desc';
  dateFrom?: string | undefined;
  dateTo?: string | undefined;
  status?: DocumentStatus | undefined;
  supplierId?: string | undefined;
  mode?: PaymentMode | undefined;
}

export type PaymentExportQuery = Omit<PaymentListQuery, 'page' | 'pageSize'>;

/** The header columns a draft save writes. */
export interface PaymentHeaderValues {
  supplierId: string;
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

export interface AllocationValues {
  targetType: AllocationTarget;
  purchaseBillId: string | null;
  amount: string;
}

export interface PaymentRow extends PaymentHeaderValues {
  id: string;
  number: string | null;
  status: DocumentStatus;
  supplierCode: string;
  supplierName: string;
  createdAt: Date;
  updatedAt: Date;
  postedAt: Date | null;
  cancelledAt: Date | null;
}

export interface AllocationRow extends AllocationValues {
  id: string;
  lineNo: number;
  billNumber: string | null;
  billDate: string | null;
  billDueDate: string | null;
  supplierBillNo: string | null;
  billGrandTotal: string | null;
}

const columns = {
  id: payments.id,
  number: payments.number,
  // `payments_status_ck` / `payments_mode_ck` keep these inside the fixed lists.
  status: sql<DocumentStatus>`${payments.status}`,
  documentDate: payments.documentDate,
  notes: payments.notes,
  supplierId: payments.supplierId,
  supplierCode: suppliers.code,
  supplierName: suppliers.name,
  mode: sql<PaymentMode>`${payments.mode}`,
  referenceNo: payments.referenceNo,
  referenceDate: payments.referenceDate,
  amount: payments.amount,
  tdsAmount: payments.tdsAmount,
  allocatedTotal: payments.allocatedTotal,
  onAccountAmount: payments.onAccountAmount,
  createdAt: payments.createdAt,
  updatedAt: payments.updatedAt,
  postedAt: payments.postedAt,
  cancelledAt: payments.cancelledAt,
};

const spec = listSpec<PaymentSort>({
  search: [payments.number, payments.referenceNo, suppliers.name],
  sort: {
    number: payments.number,
    documentDate: payments.documentDate,
    amount: payments.amount,
  },
  defaultSort: 'documentDate',
  id: payments.id,
  isActive: null,
});

const inCompany = (t: TenantTx) => eq(payments.companyId, t.companyId);

const supplierJoin = (t: TenantTx) =>
  and(eq(suppliers.id, payments.supplierId), eq(suppliers.companyId, t.companyId));

function selectPayments(t: TenantTx) {
  return t.tx.select(columns).from(payments).innerJoin(suppliers, supplierJoin(t));
}

function filterWhere(t: TenantTx, query: PaymentExportQuery): SQL | undefined {
  return listWhere(
    spec,
    { q: query.q, status: 'all' },
    inCompany(t),
    query.status === undefined ? undefined : eq(payments.status, query.status),
    query.supplierId === undefined ? undefined : eq(payments.supplierId, query.supplierId),
    query.mode === undefined ? undefined : eq(payments.mode, query.mode),
    query.dateFrom === undefined ? undefined : gte(payments.documentDate, query.dateFrom),
    query.dateTo === undefined ? undefined : lte(payments.documentDate, query.dateTo),
  );
}

export function listPayments(t: TenantTx, query: PaymentListQuery): Promise<ListPage<PaymentRow>> {
  const where = filterWhere(t, query);
  return listPage(query, {
    rows: (limit, offset) =>
      selectPayments(t)
        .where(where)
        .orderBy(...listOrderBy(spec, query))
        .limit(limit)
        .offset(offset),
    count: async () => {
      // The search may hit the supplier name, so the count joins the supplier too.
      const [row] = await t.tx
        .select({ total: count() })
        .from(payments)
        .innerJoin(suppliers, supplierJoin(t))
        .where(where);
      return row?.total ?? 0;
    },
  });
}

/** Every row matching the list filters, in list order (export). */
export function allPayments(t: TenantTx, query: PaymentExportQuery): Promise<PaymentRow[]> {
  const where = filterWhere(t, query);
  return allRows((limit, offset) =>
    selectPayments(t)
      .where(where)
      .orderBy(...listOrderBy(spec, query))
      .limit(limit)
      .offset(offset),
  );
}

/** One payment, or null. `forUpdate` locks the payment row only. */
export async function findPayment(
  t: TenantTx,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<PaymentRow | null> {
  const query = selectPayments(t).where(and(inCompany(t), eq(payments.id, id)));
  const [row] =
    options.forUpdate === true ? await query.for('update', { of: payments }) : await query;
  return row ?? null;
}

/** The payment's allocations in line order, with each bill's number and amounts. */
export function paymentAllocationRows(t: TenantTx, paymentId: string): Promise<AllocationRow[]> {
  return t.tx
    .select({
      id: paymentAllocations.id,
      lineNo: paymentAllocations.lineNo,
      targetType: sql<AllocationTarget>`${paymentAllocations.targetType}`,
      purchaseBillId: paymentAllocations.purchaseBillId,
      amount: paymentAllocations.amount,
      billNumber: purchaseBills.number,
      billDate: purchaseBills.documentDate,
      billDueDate: purchaseBills.dueDate,
      supplierBillNo: purchaseBills.supplierBillNo,
      billGrandTotal: purchaseBills.grandTotal,
    })
    .from(paymentAllocations)
    .leftJoin(
      purchaseBills,
      and(
        eq(purchaseBills.id, paymentAllocations.purchaseBillId),
        eq(purchaseBills.companyId, t.companyId),
      ),
    )
    .where(
      and(
        eq(paymentAllocations.companyId, t.companyId),
        eq(paymentAllocations.paymentId, paymentId),
      ),
    )
    .orderBy(asc(paymentAllocations.lineNo));
}

export async function insertPayment(
  t: TenantTx,
  values: PaymentHeaderValues,
  userId: string,
): Promise<string> {
  const [row] = await t.tx
    .insert(payments)
    .values({ ...values, companyId: t.companyId, createdBy: userId, updatedBy: userId })
    .returning({ id: payments.id });
  if (!row) throw new Error('Payment insert returned no row');
  return row.id;
}

export async function updatePayment(
  t: TenantTx,
  id: string,
  values: PaymentHeaderValues,
  userId: string,
): Promise<void> {
  const updated = await t.tx
    .update(payments)
    .set({ ...values, updatedBy: userId })
    .where(and(inCompany(t), eq(payments.id, id)))
    .returning({ id: payments.id });
  if (updated.length === 0) throw new Error(`Payment ${id} vanished inside its transaction`);
}

/** Replaces a draft's allocations (full input on every save). */
export async function replaceAllocations(
  t: TenantTx,
  paymentId: string,
  allocations: readonly AllocationValues[],
): Promise<void> {
  await t.tx
    .delete(paymentAllocations)
    .where(
      and(
        eq(paymentAllocations.companyId, t.companyId),
        eq(paymentAllocations.paymentId, paymentId),
      ),
    );
  if (allocations.length === 0) return;
  await t.tx.insert(paymentAllocations).values(
    allocations.map((allocation, index) => ({
      ...allocation,
      companyId: t.companyId,
      paymentId,
      lineNo: index + 1,
    })),
  );
}

/** Deletes a draft (its allocations go with it: `ON DELETE CASCADE`). */
export async function deletePayment(t: TenantTx, id: string): Promise<void> {
  const deleted = await t.tx
    .delete(payments)
    .where(and(inCompany(t), eq(payments.id, id)))
    .returning({ id: payments.id });
  if (deleted.length === 0) throw new Error(`Payment ${id} vanished inside its transaction`);
}

export async function markPaymentPosted(
  t: TenantTx,
  id: string,
  number: string,
  userId: string,
): Promise<void> {
  const updated = await t.tx
    .update(payments)
    .set({ status: 'POSTED', number, postedAt: new Date(), postedBy: userId, updatedBy: userId })
    .where(and(inCompany(t), eq(payments.id, id), eq(payments.status, 'DRAFT')))
    .returning({ id: payments.id });
  if (updated.length === 0) throw new Error(`Payment ${id} is no longer a draft`);
}

export async function markPaymentCancelled(t: TenantTx, id: string, userId: string): Promise<void> {
  const updated = await t.tx
    .update(payments)
    .set({ status: 'CANCELLED', cancelledAt: new Date(), cancelledBy: userId, updatedBy: userId })
    .where(and(inCompany(t), eq(payments.id, id), eq(payments.status, 'POSTED')))
    .returning({ id: payments.id });
  if (updated.length === 0) throw new Error(`Payment ${id} is no longer posted`);
}
