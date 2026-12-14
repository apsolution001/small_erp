/**
 * GST & TDS summary queries (read only; calculation only, no filing):
 * - input GST: posted purchase bills grouped by the month of the bill date;
 * - TDS: posted payments with TDS, grouped by the month of the payment date and the supplier.
 * - output GST: posted sales invoices grouped by the month of the invoice date (sales returns carry
 *   no tax amounts, so nothing is netted off);
 * - customer TDS: posted receipts with TDS, grouped by the month of the receipt date and the customer.
 * Cancelled and draft documents never count. Every query filters by `t.companyId`.
 */
import { and, asc, count, eq, gt, gte, lte, sql } from 'drizzle-orm';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import {
  companies,
  customers,
  payments,
  purchaseBills,
  receipts,
  salesInvoices,
  suppliers,
} from '../../../db/schema/index.js';

export interface DateRange {
  dateFrom: string;
  dateTo: string;
}

export interface GstMonthRow {
  month: string;
  billCount: number;
  taxable: string;
  cgst: string;
  sgst: string;
  igst: string;
}

export interface TdsRow {
  month: string;
  supplierId: string;
  supplierCode: string;
  supplierName: string;
  paymentCount: number;
  paid: string;
  tds: string;
}

const sumMoney = (column: unknown) => sql<string>`coalesce(sum(${column}), 0)::numeric(15,2)::text`;

export async function companyHeader(
  t: TenantTx,
): Promise<{ name: string; gstin: string | null; tan: string | null }> {
  const [row] = await t.tx
    .select({ name: companies.name, gstin: companies.gstin, tan: companies.tan })
    .from(companies)
    .where(eq(companies.id, t.companyId));
  if (!row) throw new Error(`Company ${t.companyId} not found`);
  return row;
}

export function gstByMonth(t: TenantTx, range: DateRange): Promise<GstMonthRow[]> {
  const month = sql<string>`to_char(${purchaseBills.documentDate}, 'YYYY-MM')`;
  return t.tx
    .select({
      month,
      billCount: count(),
      taxable: sumMoney(purchaseBills.taxableTotal),
      cgst: sumMoney(purchaseBills.cgstTotal),
      sgst: sumMoney(purchaseBills.sgstTotal),
      igst: sumMoney(purchaseBills.igstTotal),
    })
    .from(purchaseBills)
    .where(
      and(
        eq(purchaseBills.companyId, t.companyId),
        eq(purchaseBills.status, 'POSTED'),
        gte(purchaseBills.documentDate, range.dateFrom),
        lte(purchaseBills.documentDate, range.dateTo),
      ),
    )
    .groupBy(month)
    .orderBy(asc(month));
}

export function tdsByMonthAndSupplier(t: TenantTx, range: DateRange): Promise<TdsRow[]> {
  const month = sql<string>`to_char(${payments.documentDate}, 'YYYY-MM')`;
  return t.tx
    .select({
      month,
      supplierId: suppliers.id,
      supplierCode: suppliers.code,
      supplierName: suppliers.name,
      paymentCount: count(),
      paid: sumMoney(payments.amount),
      tds: sumMoney(payments.tdsAmount),
    })
    .from(payments)
    .innerJoin(
      suppliers,
      and(eq(suppliers.id, payments.supplierId), eq(suppliers.companyId, t.companyId)),
    )
    .where(
      and(
        eq(payments.companyId, t.companyId),
        eq(payments.status, 'POSTED'),
        gt(payments.tdsAmount, '0'),
        gte(payments.documentDate, range.dateFrom),
        lte(payments.documentDate, range.dateTo),
      ),
    )
    .groupBy(month, suppliers.id, suppliers.code, suppliers.name)
    .orderBy(asc(month), asc(suppliers.code), asc(suppliers.id));
}

export interface CustomerTdsRow {
  month: string;
  customerId: string;
  customerCode: string;
  customerName: string;
  receiptCount: number;
  received: string;
  tds: string;
}

export function outputGstByMonth(t: TenantTx, range: DateRange): Promise<GstMonthRow[]> {
  const month = sql<string>`to_char(${salesInvoices.documentDate}, 'YYYY-MM')`;
  return t.tx
    .select({
      month,
      billCount: count(),
      taxable: sumMoney(salesInvoices.taxableTotal),
      cgst: sumMoney(salesInvoices.cgstTotal),
      sgst: sumMoney(salesInvoices.sgstTotal),
      igst: sumMoney(salesInvoices.igstTotal),
    })
    .from(salesInvoices)
    .where(
      and(
        eq(salesInvoices.companyId, t.companyId),
        eq(salesInvoices.status, 'POSTED'),
        gte(salesInvoices.documentDate, range.dateFrom),
        lte(salesInvoices.documentDate, range.dateTo),
      ),
    )
    .groupBy(month)
    .orderBy(asc(month));
}

export function tdsByMonthAndCustomer(t: TenantTx, range: DateRange): Promise<CustomerTdsRow[]> {
  const month = sql<string>`to_char(${receipts.documentDate}, 'YYYY-MM')`;
  return t.tx
    .select({
      month,
      customerId: customers.id,
      customerCode: customers.code,
      customerName: customers.name,
      receiptCount: count(),
      received: sumMoney(receipts.amount),
      tds: sumMoney(receipts.tdsAmount),
    })
    .from(receipts)
    .innerJoin(
      customers,
      and(eq(customers.id, receipts.customerId), eq(customers.companyId, t.companyId)),
    )
    .where(
      and(
        eq(receipts.companyId, t.companyId),
        eq(receipts.status, 'POSTED'),
        gt(receipts.tdsAmount, '0'),
        gte(receipts.documentDate, range.dateFrom),
        lte(receipts.documentDate, range.dateTo),
      ),
    )
    .groupBy(month, customers.id, customers.code, customers.name)
    .orderBy(asc(month), asc(customers.code), asc(customers.id));
}
