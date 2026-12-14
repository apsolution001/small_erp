/**
 * GST & TDS summary routes (contract `accounts/reports.ts`, permissions `accounts.gstTds.*`).
 *
 *   GET /api/accounts/gst-tds?dateFrom&dateTo                  the summary        .view
 *   GET /api/accounts/gst-tds/export?dateFrom&dateTo&section   CSV (gst | outputGst | tds | customerTds) .export
 *
 * Each CSV starts with the company name, GSTIN / TAN and the period, then the month (or month ×
 * supplier) lines and a Total line.
 */
import {
  API_BASE_PATH,
  gstTdsExportQuerySchema,
  gstTdsQuerySchema,
  gstTdsSummarySchema,
  type GstTdsSection,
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

const OUTPUT_GST_HEADERS = [
  'Month',
  'Invoices',
  'Taxable',
  'CGST',
  'SGST',
  'IGST',
  'Total GST',
] as const;
const CUSTOMER_TDS_HEADERS = [
  'Month',
  'Customer code',
  'Customer',
  'Receipts',
  'Received',
  'TDS',
] as const;

/** Input GST (`gst`, "Bills") or output GST (`outputGst`, "Invoices"). */
function gstCsv(report: GstTdsSummary, section: 'gst' | 'outputGst'): string {
  const { months, totals } = report[section];
  const count = section === 'gst' ? 'Bills' : 'Invoices';
  const line = (month: string, row: typeof totals): Cells => ({
    Month: month,
    [count]: String(row.billCount),
    Taxable: row.taxable,
    CGST: row.cgst,
    SGST: row.sgst,
    IGST: row.igst,
    'Total GST': row.totalTax,
  });
  return toCsv(columns(section === 'gst' ? GST_HEADERS : OUTPUT_GST_HEADERS), [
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

function customerTdsCsv(report: GstTdsSummary): string {
  const { rows, totals } = report.customerTds;
  return toCsv(columns(CUSTOMER_TDS_HEADERS), [
    ...headerLines(report, 'Month'),
    ...rows.map((row): Cells => ({
      Month: row.month,
      'Customer code': row.customer.code,
      Customer: row.customer.name,
      Receipts: String(row.receiptCount),
      Received: row.received,
      TDS: row.tds,
    })),
    { Month: 'Total', Received: totals.received, TDS: totals.tds },
  ]);
}

function sectionCsv(report: GstTdsSummary, section: GstTdsSection): string {
  switch (section) {
    case 'gst':
    case 'outputGst':
      return gstCsv(report, section);
    case 'tds':
      return tdsCsv(report);
    case 'customerTds':
      return customerTdsCsv(report);
  }
}

/** File name per section (`gst-summary`, `output-gst-summary`, …). */
const SECTION_FILES: Readonly<Record<GstTdsSection, string>> = {
  gst: 'gst-summary',
  outputGst: 'output-gst-summary',
  tds: 'tds-summary',
  customerTds: 'customer-tds-summary',
};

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
      return sendCsv(reply, csvFileName(SECTION_FILES[section]), sectionCsv(report, section));
    },
  );

  done();
};
