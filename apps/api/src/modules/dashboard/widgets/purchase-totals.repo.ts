/**
 * Purchase totals of the dashboard: POSTED purchase bills by the month of their date (drafts and
 * cancelled bills never count; purchase returns are not netted off). Filters by `t.companyId`;
 * uses the `(company_id, document_date)` index.
 */
import { and, count, eq, gte, lte, sql } from 'drizzle-orm';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { purchaseBills } from '../../../db/schema/index.js';

export interface MonthPurchase {
  /** `2026-07` */
  month: string;
  bills: number;
  /** Before GST. */
  taxable: string;
  /** Including GST (the bills' grand totals). */
  total: string;
}

const money = (column: unknown) => sql<string>`coalesce(sum(${column}), 0)::numeric(15,2)::text`;

/** One row per month that has at least one posted bill in `[dateFrom, dateTo]`. */
export function purchaseByMonth(
  t: TenantTx,
  range: { dateFrom: string; dateTo: string },
): Promise<MonthPurchase[]> {
  const month = sql<string>`to_char(${purchaseBills.documentDate}, 'YYYY-MM')`;
  return t.tx
    .select({
      month,
      bills: count(),
      taxable: money(purchaseBills.taxableTotal),
      total: money(purchaseBills.grandTotal),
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
    .groupBy(month);
}
