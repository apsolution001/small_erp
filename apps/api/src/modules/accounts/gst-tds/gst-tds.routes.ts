/**
 * GST & TDS summary routes (contract `accounts/reports.ts`, permissions `accounts.gstTds.*`).
 *
 *   GET /api/accounts/gst-tds?dateFrom&dateTo          the summary                       .view
 *   GET /api/accounts/gst-tds/export?dateFrom&dateTo   Excel (.xlsx), one sheet per section .export
 *
 * The workbook has one worksheet per section, in the screen's order: Output GST, Input GST,
 * Customer TDS, TDS. Each sheet starts with title lines (company name, GSTIN, TAN, period), then
 * the header row, the month (or month × party) lines and a Total line. Counts and amounts are
 * number cells so they add up in Excel.
 */
import {
  API_BASE_PATH,
  gstTdsExportQuerySchema,
  gstTdsQuerySchema,
  gstTdsSummarySchema,
  type GstTdsSummary,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import {
  sendXlsx,
  toXlsxSheets,
  xlsxFileName,
  type XlsxCell,
  type XlsxColumn,
  type XlsxSheet,
} from '../../../core/export/xlsx.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import { exportGstTds, gstTdsSummary } from './gst-tds.service.js';

const BASE = `${API_BASE_PATH}/accounts/gst-tds`;

type Cells = Readonly<Record<string, XlsxCell>>;

/** Column headers that hold counts or amounts (number cells). */
const NUMERIC_HEADERS: ReadonlySet<string> = new Set([
  'Bills',
  'Invoices',
  'Taxable',
  'CGST',
  'SGST',
  'IGST',
  'Total GST',
  'Payments',
  'Paid',
  'Receipts',
  'Received',
  'TDS',
]);

function columns(headers: readonly string[]): XlsxColumn<Cells>[] {
  return headers.map((header) => ({
    header,
    value: (row: Cells) => row[header],
    numeric: NUMERIC_HEADERS.has(header),
  }));
}

/** Lines naming the company and the period, above the header row of every sheet. */
function titleLines(report: GstTdsSummary): string[] {
  return [
    report.company.name,
    `GSTIN ${report.company.gstin ?? '-'}`,
    `TAN ${report.company.tan ?? '-'}`,
    `Period ${report.dateFrom} to ${report.dateTo}`,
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
function gstSheet(report: GstTdsSummary, section: 'gst' | 'outputGst'): XlsxSheet<Cells> {
  const { months, totals } = report[section];
  const count = section === 'gst' ? 'Bills' : 'Invoices';
  const line = (month: string, row: typeof totals): Cells => ({
    Month: month,
    [count]: row.billCount,
    Taxable: row.taxable,
    CGST: row.cgst,
    SGST: row.sgst,
    IGST: row.igst,
    'Total GST': row.totalTax,
  });
  return {
    name: section === 'gst' ? 'Input GST' : 'Output GST',
    titleLines: titleLines(report),
    columns: columns(section === 'gst' ? GST_HEADERS : OUTPUT_GST_HEADERS),
    rows: [...months.map((row) => line(row.month, row)), line('Total', totals)],
  };
}

function tdsSheet(report: GstTdsSummary): XlsxSheet<Cells> {
  const { rows, totals } = report.tds;
  return {
    name: 'TDS',
    titleLines: titleLines(report),
    columns: columns(TDS_HEADERS),
    rows: [
      ...rows.map((row): Cells => ({
        Month: row.month,
        'Supplier code': row.supplier.code,
        Supplier: row.supplier.name,
        Payments: row.paymentCount,
        Paid: row.paid,
        TDS: row.tds,
      })),
      { Month: 'Total', Paid: totals.paid, TDS: totals.tds },
    ],
  };
}

function customerTdsSheet(report: GstTdsSummary): XlsxSheet<Cells> {
  const { rows, totals } = report.customerTds;
  return {
    name: 'Customer TDS',
    titleLines: titleLines(report),
    columns: columns(CUSTOMER_TDS_HEADERS),
    rows: [
      ...rows.map((row): Cells => ({
        Month: row.month,
        'Customer code': row.customer.code,
        Customer: row.customer.name,
        Receipts: row.receiptCount,
        Received: row.received,
        TDS: row.tds,
      })),
      { Month: 'Total', Received: totals.received, TDS: totals.tds },
    ],
  };
}

/** Every section, in the screen's order. */
function reportSheets(report: GstTdsSummary): XlsxSheet<Cells>[] {
  return [
    gstSheet(report, 'outputGst'),
    gstSheet(report, 'gst'),
    customerTdsSheet(report),
    tdsSheet(report),
  ];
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
      const report = await exportGstTds(serviceContext(request), request.query);
      const xlsx = await toXlsxSheets(reportSheets(report));
      return sendXlsx(reply, xlsxFileName('gst-tds-summary'), xlsx);
    },
  );

  done();
};
