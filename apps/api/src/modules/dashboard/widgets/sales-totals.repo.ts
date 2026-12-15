/**
 * Sales totals of the dashboard: POSTED sales invoices by the month of their date (drafts and
 * cancelled invoices never count; sales returns are not netted off). Filters by `t.companyId`;
 * uses the `(company_id, document_date)` index.
 */
import { and, count, eq, gte, lte, sql } from 'drizzle-orm';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { salesInvoices } from '../../../db/schema/index.js';

export interface MonthSales {
  /** `2026-07` */
  month: string;
  invoices: number;
  /** Before GST. */
  taxable: string;
  /** Including GST (the invoices' grand totals). */
  total: string;
}

const money = (column: unknown) => sql<string>`coalesce(sum(${column}), 0)::numeric(15,2)::text`;

/** One row per month that has at least one posted invoice in `[dateFrom, dateTo]`. */
export function salesByMonth(
  t: TenantTx,
  range: { dateFrom: string; dateTo: string },
): Promise<MonthSales[]> {
  const month = sql<string>`to_char(${salesInvoices.documentDate}, 'YYYY-MM')`;
  return t.tx
    .select({
      month,
      invoices: count(),
      taxable: money(salesInvoices.taxableTotal),
      total: money(salesInvoices.grandTotal),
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
    .groupBy(month);
}
