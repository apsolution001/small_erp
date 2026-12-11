/**
 * GST & TDS summary (read only; contract `gstTdsQuerySchema` / `gstTdsSummarySchema`): month-wise
 * input GST from posted purchase bills and TDS deducted on posted payments per supplier per month,
 * with the company's GSTIN and TAN in the header. Calculation only — no filing (owner, 2026-12-11).
 *
 * Both dates are required, "from" on or before "to" and at most 36 months apart (field errors on
 * `dateTo`). Totals are exact sums of the month lines (paise). The export is audited.
 */
import { paiseToMoney, toPaise, type GstTdsSummary } from '@erp/shared';
import { writeAudit } from '../../../core/audit/audit.js';
import { fieldErrors } from '../../../core/http/app-error.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { assertDateRange, monthsSpanned } from '../accounts-dates.js';
import {
  companyHeader,
  gstByMonth,
  tdsByMonthAndSupplier,
  type DateRange,
} from './gst-tds.repo.js';

/** Longest range one summary covers. */
export const MAX_SUMMARY_MONTHS = 36;

function sum(values: readonly string[]): string {
  return paiseToMoney(values.reduce((total, value) => total + toPaise(value), 0n));
}

function assertRange(range: DateRange): void {
  assertDateRange(range);
  if (monthsSpanned(range.dateFrom, range.dateTo) > MAX_SUMMARY_MONTHS) {
    throw fieldErrors([
      {
        path: 'dateTo',
        code: 'range_too_long',
        message: `Choose at most ${String(MAX_SUMMARY_MONTHS)} months.`,
      },
    ]);
  }
}

async function summary(t: TenantTx, range: DateRange): Promise<GstTdsSummary> {
  const company = await companyHeader(t);
  const gst = await gstByMonth(t, range);
  const tds = await tdsByMonthAndSupplier(t, range);
  const months = gst.map((row) => ({
    month: row.month,
    billCount: row.billCount,
    taxable: row.taxable,
    cgst: row.cgst,
    sgst: row.sgst,
    igst: row.igst,
    totalTax: sum([row.cgst, row.sgst, row.igst]),
  }));
  return {
    company,
    dateFrom: range.dateFrom,
    dateTo: range.dateTo,
    gst: {
      months,
      totals: {
        billCount: months.reduce((total, row) => total + row.billCount, 0),
        taxable: sum(months.map((row) => row.taxable)),
        cgst: sum(months.map((row) => row.cgst)),
        sgst: sum(months.map((row) => row.sgst)),
        igst: sum(months.map((row) => row.igst)),
        totalTax: sum(months.map((row) => row.totalTax)),
      },
    },
    tds: {
      rows: tds.map((row) => ({
        id: `${row.month}:${row.supplierId}`,
        month: row.month,
        supplier: { id: row.supplierId, code: row.supplierCode, name: row.supplierName },
        paymentCount: row.paymentCount,
        paid: row.paid,
        tds: row.tds,
      })),
      totals: { paid: sum(tds.map((row) => row.paid)), tds: sum(tds.map((row) => row.tds)) },
    },
  };
}

export function gstTdsSummary(ctx: ServiceContext, range: DateRange): Promise<GstTdsSummary> {
  assertRange(range);
  return withTenant(ctx.db, ctx.scope.companyId, (t) => summary(t, range));
}

/** The summary for one export section, audited. */
export function exportGstTds(
  ctx: ServiceContext,
  query: DateRange & { section: 'gst' | 'tds' },
): Promise<GstTdsSummary> {
  assertRange(query);
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const result = await summary(t, query);
    await writeAudit(t.tx, ctx.scope, {
      action: 'accounts.gstTds.export',
      entityType: 'gstTdsSummary',
      changes: {
        filters: { dateFrom: query.dateFrom, dateTo: query.dateTo, section: query.section },
        rows: query.section === 'gst' ? result.gst.months.length : result.tds.rows.length,
      },
    });
    return result;
  });
}
