/**
 * What a payment settles: the supplier (its TDS % and opening balance), its POSTED purchase bills,
 * and the paid amounts payments raise and lower. Every query takes a `TenantTx` and filters by
 * `t.companyId`.
 *
 * Locks (post / cancel): bills are locked `FOR UPDATE` in id order, so two payments settling the
 * same bills queue instead of deadlocking; the supplier row is locked `FOR UPDATE` when the
 * opening balance is settled (Supplier edit locks it too, see `payment-guards.ts`).
 */
import { and, asc, eq, inArray, lte, sql } from 'drizzle-orm';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { payments, purchaseBills, suppliers } from '../../../db/schema/index.js';

export interface PaymentSupplierRef {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  tdsPct: string;
  openingBalance: string;
  openingBalanceDate: string | null;
}

export interface BillRef {
  id: string;
  number: string | null;
  status: string;
  supplierId: string;
  documentDate: string;
  /** The bill's due date, else its date. */
  dueDate: string;
  supplierBillNo: string;
  grandTotal: string;
  taxableTotal: string;
  paidAmount: string;
}

/** A supplier of the company (any status), or null. `lock` = `FOR UPDATE`. */
export async function findPaymentSupplier(
  t: TenantTx,
  id: string,
  options: { lock?: boolean } = {},
): Promise<PaymentSupplierRef | null> {
  const query = t.tx
    .select({
      id: suppliers.id,
      code: suppliers.code,
      name: suppliers.name,
      isActive: suppliers.isActive,
      tdsPct: suppliers.tdsPct,
      openingBalance: suppliers.openingBalance,
      openingBalanceDate: suppliers.openingBalanceDate,
    })
    .from(suppliers)
    .where(and(eq(suppliers.companyId, t.companyId), eq(suppliers.id, id)));
  const [row] = options.lock === true ? await query.for('update') : await query;
  return row ?? null;
}

const billColumns = {
  id: purchaseBills.id,
  number: purchaseBills.number,
  status: purchaseBills.status,
  supplierId: purchaseBills.supplierId,
  documentDate: purchaseBills.documentDate,
  dueDate: sql<string>`coalesce(${purchaseBills.dueDate}, ${purchaseBills.documentDate})`,
  supplierBillNo: purchaseBills.supplierBillNo,
  grandTotal: purchaseBills.grandTotal,
  taxableTotal: purchaseBills.taxableTotal,
  paidAmount: purchaseBills.paidAmount,
};

/** Bills of the company by id (any status). `lock` = `FOR UPDATE`, taken in id order. */
export async function findBillRefs(
  t: TenantTx,
  ids: readonly string[],
  options: { lock?: boolean } = {},
): Promise<Map<string, BillRef>> {
  if (ids.length === 0) return new Map();
  const query = t.tx
    .select(billColumns)
    .from(purchaseBills)
    .where(and(eq(purchaseBills.companyId, t.companyId), inArray(purchaseBills.id, [...ids])))
    .orderBy(asc(purchaseBills.id));
  const rows = options.lock === true ? await query.for('update') : await query;
  return new Map(rows.map((row) => [row.id, row]));
}

/** The supplier's posted bills with a balance, oldest due first (dated on or before `asOf`). */
export function openBills(
  t: TenantTx,
  supplierId: string,
  asOf: string | undefined,
): Promise<BillRef[]> {
  return t.tx
    .select(billColumns)
    .from(purchaseBills)
    .where(
      and(
        eq(purchaseBills.companyId, t.companyId),
        eq(purchaseBills.supplierId, supplierId),
        eq(purchaseBills.status, 'POSTED'),
        sql`${purchaseBills.paidAmount} < ${purchaseBills.grandTotal}`,
        asOf === undefined ? undefined : lte(purchaseBills.documentDate, asOf),
      ),
    )
    .orderBy(
      asc(sql`coalesce(${purchaseBills.dueDate}, ${purchaseBills.documentDate})`),
      asc(purchaseBills.documentDate),
      asc(purchaseBills.number),
      asc(purchaseBills.id),
    );
}

/** Money on account with the supplier: the unallocated part of its posted payments. */
export async function supplierOnAccount(t: TenantTx, supplierId: string): Promise<string> {
  const [row] = await t.tx
    .select({
      total: sql<string>`coalesce(sum(${payments.onAccountAmount}), 0)::numeric(15,2)::text`,
    })
    .from(payments)
    .where(
      and(
        eq(payments.companyId, t.companyId),
        eq(payments.supplierId, supplierId),
        eq(payments.status, 'POSTED'),
      ),
    );
  return row?.total ?? '0.00';
}

/**
 * Adds `delta` (negative to take back) to a bill's paid amount. The bill must be locked by the
 * caller; `purchase_bills_paid_amount_ck` (0 ≤ paid ≤ total) is the last line of defence.
 */
export async function addToBillPaid(t: TenantTx, billId: string, delta: string): Promise<void> {
  // `updated_by` stays: the bill itself was not edited (the payment's audit row says who paid).
  const updated = await t.tx
    .update(purchaseBills)
    .set({ paidAmount: sql`${purchaseBills.paidAmount} + ${delta}::numeric` })
    .where(and(eq(purchaseBills.companyId, t.companyId), eq(purchaseBills.id, billId)))
    .returning({ id: purchaseBills.id });
  if (updated.length === 0)
    throw new Error(`Purchase bill ${billId} vanished inside its transaction`);
}
