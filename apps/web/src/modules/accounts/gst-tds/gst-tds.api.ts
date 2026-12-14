/**
 * GST & TDS summary: API hooks and the default period (contract `@erp/shared` accounts/reports.ts,
 * `gstTdsQuerySchema` / `gstTdsSummarySchema`). Calculation only — no filing.
 *
 *   GET /accounts/gst-tds?dateFrom&dateTo                   → useReport
 *   GET /accounts/gst-tds/export?dateFrom&dateTo&section    → useExport (section gst | outputGst | tds | customerTds)
 */
import { gstTdsSummarySchema } from '@erp/shared';
import { isIsoDate } from '@/components/document/document-list';
import { createAccountsReportApi } from '../report-api';

export const gstTdsApi = createAccountsReportApi({
  path: '/accounts/gst-tds',
  name: 'gstTds',
  schema: gstTdsSummarySchema,
  exportFileName: 'gst-tds-summary.csv',
});

/** Filters kept in the URL: the period. */
export const GST_TDS_URL_FILTERS = { dateFrom: isIsoDate, dateTo: isIsoDate };

/**
 * The Indian financial year (1 April – 31 March) that `today` falls in, up to today: the period
 * shown until the user picks dates. Pure, unit-tested.
 */
export function defaultPeriod(today: string): { dateFrom: string; dateTo: string } {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const startYear = month >= 4 ? year : year - 1;
  return { dateFrom: `${String(startYear)}-04-01`, dateTo: today };
}
