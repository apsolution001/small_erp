/**
 * What a receipt settles: the customer (its opening balance), its POSTED sales invoices, and the
 * paid amounts receipts raise and lower. Every query takes a `TenantTx` and filters by
 * `t.companyId`.
 *
 * Locks (post / cancel): invoices are locked `FOR UPDATE` in id order, so two receipts settling the
 * same invoices queue instead of deadlocking; the customer row is locked `FOR UPDATE` when the
 * opening balance is settled (Customer edit locks it too, see `receipt-guards.ts`).
 */
import { and, asc, eq, inArray, lte, sql } from 'drizzle-orm';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { customers, receipts, salesInvoices } from '../../../db/schema/index.js';

export interface ReceiptCustomerRef {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  openingBalance: string;
  openingBalanceDate: string | null;
}

export interface InvoiceRef {
  id: string;
  number: string | null;
  status: string;
  customerId: string;
  documentDate: string;
  /** The invoice's due date, else its date. */
  dueDate: string;
  grandTotal: string;
  paidAmount: string;
}

/** A customer of the company (any status), or null. `lock` = `FOR UPDATE`. */
export async function findReceiptCustomer(
  t: TenantTx,
  id: string,
  options: { lock?: boolean } = {},
): Promise<ReceiptCustomerRef | null> {
  const query = t.tx
    .select({
      id: customers.id,
      code: customers.code,
      name: customers.name,
      isActive: customers.isActive,
      openingBalance: customers.openingBalance,
      openingBalanceDate: customers.openingBalanceDate,
    })
    .from(customers)
    .where(and(eq(customers.companyId, t.companyId), eq(customers.id, id)));
  const [row] = options.lock === true ? await query.for('update') : await query;
  return row ?? null;
}

const dueDate = sql<string>`coalesce(${salesInvoices.dueDate}, ${salesInvoices.documentDate})`;

const invoiceColumns = {
  id: salesInvoices.id,
  number: salesInvoices.number,
  status: salesInvoices.status,
  customerId: salesInvoices.customerId,
  documentDate: salesInvoices.documentDate,
  dueDate,
  grandTotal: salesInvoices.grandTotal,
  paidAmount: salesInvoices.paidAmount,
};

/** Invoices of the company by id (any status). `lock` = `FOR UPDATE`, taken in id order. */
export async function findInvoiceRefs(
  t: TenantTx,
  ids: readonly string[],
  options: { lock?: boolean } = {},
): Promise<Map<string, InvoiceRef>> {
  if (ids.length === 0) return new Map();
  const query = t.tx
    .select(invoiceColumns)
    .from(salesInvoices)
    .where(and(eq(salesInvoices.companyId, t.companyId), inArray(salesInvoices.id, [...ids])))
    .orderBy(asc(salesInvoices.id));
  const rows = options.lock === true ? await query.for('update') : await query;
  return new Map(rows.map((row) => [row.id, row]));
}

/** The customer's posted invoices with a balance, oldest due first (dated on or before `asOf`). */
export function openInvoices(
  t: TenantTx,
  customerId: string,
  asOf: string | undefined,
): Promise<InvoiceRef[]> {
  return t.tx
    .select(invoiceColumns)
    .from(salesInvoices)
    .where(
      and(
        eq(salesInvoices.companyId, t.companyId),
        eq(salesInvoices.customerId, customerId),
        eq(salesInvoices.status, 'POSTED'),
        sql`${salesInvoices.paidAmount} < ${salesInvoices.grandTotal}`,
        asOf === undefined ? undefined : lte(salesInvoices.documentDate, asOf),
      ),
    )
    .orderBy(
      asc(dueDate),
      asc(salesInvoices.documentDate),
      asc(salesInvoices.number),
      asc(salesInvoices.id),
    );
}

/** Money on account from the customer: the unallocated part of its posted receipts. */
export async function customerOnAccount(t: TenantTx, customerId: string): Promise<string> {
  const [row] = await t.tx
    .select({
      total: sql<string>`coalesce(sum(${receipts.onAccountAmount}), 0)::numeric(15,2)::text`,
    })
    .from(receipts)
    .where(
      and(
        eq(receipts.companyId, t.companyId),
        eq(receipts.customerId, customerId),
        eq(receipts.status, 'POSTED'),
      ),
    );
  return row?.total ?? '0.00';
}

/**
 * Adds `delta` (negative to take back) to an invoice's paid amount. The invoice must be locked by
 * the caller; `sales_invoices_paid_amount_ck` (0 ≤ paid ≤ total) is the last line of defence.
 */
export async function addToInvoicePaid(
  t: TenantTx,
  invoiceId: string,
  delta: string,
): Promise<void> {
  // `updated_by` stays: the invoice itself was not edited (the receipt's audit row says who).
  const updated = await t.tx
    .update(salesInvoices)
    .set({ paidAmount: sql`${salesInvoices.paidAmount} + ${delta}::numeric` })
    .where(and(eq(salesInvoices.companyId, t.companyId), eq(salesInvoices.id, invoiceId)))
    .returning({ id: salesInvoices.id });
  if (updated.length === 0) {
    throw new Error(`Sales invoice ${invoiceId} vanished inside its transaction`);
  }
}
