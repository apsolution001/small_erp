/**
 * GST & TDS summary routes (contract `accounts/reports.ts`, permissions `accounts.gstTds.*`).
 *
 *   GET /api/accounts/gst-tds?dateFrom&dateTo                  the summary        .view
 *   GET /api/accounts/gst-tds/export?dateFrom&dateTo&section   CSV (gst | tds)    .export
 *
 * Each CSV starts with the company name, GSTIN / TAN and the period, then the month (or month ×
 * supplier) lines and a Total line.
 */
import {
  API_BASE_PATH,
  gstTdsExportQuerySchema,
  gstTdsQuerySchema,
  gstTdsSummarySchema,
  type GstTdsSummary,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { csvFileName, sendCsv, toCsv, type CsvColumn } from '../../../core/export/csv.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import { exportGstTds, gstTdsSummary } from './gst-tds.service.js';

const BASE = `${API_BASE_PATH}/accounts/gst-tds`;

type Cells = Record<string, string>;

function columns(headers: readonly string[]): CsvColumn<Cells>[] {
  return headers.map((header) => ({ header, value: (row: Cells) => row[header] ?? '' }));
}

/** Lines naming the company and the period, above the figures. */
function headerLines(report: GstTdsSummary, first: string): Cells[] {
  return [
    { [first]: report.company.name },
    { [first]: `GSTIN ${report.company.gstin ?? '-'}` },
    { [first]: `TAN ${report.company.tan ?? '-'}` },
    { [first]: `Period ${report.dateFrom} to ${report.dateTo}` },
  ];
}

const GST_HEADERS = ['Month', 'Bills', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total GST'] as const;
const TDS_HEADERS = ['Month', 'Supplier code', 'Supplier', 'Payments', 'Paid', 'TDS'] as const;

function gstCsv(report: GstTdsSummary): string {
  const { months, totals } = report.gst;
  const line = (month: string, row: typeof totals): Cells => ({
    Month: month,
    Bills: String(row.billCount),
    Taxable: row.taxable,
    CGST: row.cgst,
    SGST: row.sgst,
    IGST: row.igst,
    'Total GST': row.totalTax,
  });
  return toCsv(columns(GST_HEADERS), [
    ...headerLines(report, 'Month'),
    ...months.map((row) => line(row.month, row)),
    line('Total', totals),
  ]);
}

function tdsCsv(report: GstTdsSummary): string {
  const { rows, totals } = report.tds;
  return toCsv(columns(TDS_HEADERS), [
    ...headerLines(report, 'Month'),
    ...rows.map((row): Cells => ({
      Month: row.month,
      'Supplier code': row.supplier.code,
      Supplier: row.supplier.name,
      Payments: String(row.paymentCount),
      Paid: row.paid,
      TDS: row.tds,
    })),
    { Month: 'Total', Paid: totals.paid, TDS: totals.tds },
  ]);
}

export const gstTdsRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'accounts.gstTds.view' } },
      schema: { querystring: gstTdsQuerySchema, response: { 200: gstTdsSummarySchema } },
    },
    (request) => gstTdsSummary(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/export`,
    {
      config: { access: { permission: 'accounts.gstTds.export' } },
      schema: { querystring: gstTdsExportQuerySchema },
    },
    async (request, reply) => {
      const { section } = request.query;
      const report = await exportGstTds(serviceContext(request), request.query);
      const csv = section === 'gst' ? gstCsv(report) : tdsCsv(report);
      return sendCsv(reply, csvFileName(`${section}-summary`), csv);
    },
  );

  done();
};
