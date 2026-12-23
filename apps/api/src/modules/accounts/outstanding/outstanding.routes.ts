/**
 * Outstanding report routes (contract `accounts/reports.ts`, permissions `accounts.outstanding.*`).
 *
 *   GET /api/accounts/outstanding          open items (paged) + party summary   .view
 *   GET /api/accounts/outstanding/export   Excel (.xlsx) of every open item     .export
 *
 * The sheet lists every open item, then one "Party total" row per party (balance per ageing bucket,
 * on account, net), so a spreadsheet shows both without a second file.
 */
import {
  AGEING_BUCKETS,
  API_BASE_PATH,
  LEDGER_ENTRY_TYPES,
  outstandingQuerySchema,
  outstandingResponseSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { sendXlsx, toXlsx, xlsxFileName, type XlsxColumn } from '../../../core/export/xlsx.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import {
  exportOutstanding,
  outstandingPage,
  type OutstandingExport,
} from './outstanding.service.js';

const BASE = `${API_BASE_PATH}/accounts/outstanding`;

interface ExportRow {
  partyCode: string;
  party: string;
  entry: string;
  number: string | null;
  reference: string | null;
  documentDate: string | null;
  dueDate: string | null;
  total: string | null;
  paid: string | null;
  balance: string;
  daysOverdue: number | null;
  bucket: string;
  onAccount: string | null;
  net: string | null;
}

const EXPORT_COLUMNS: readonly XlsxColumn<ExportRow>[] = [
  { header: 'Party code', value: (row) => row.partyCode },
  { header: 'Party', value: (row) => row.party },
  { header: 'Entry', value: (row) => row.entry },
  { header: 'Number', value: (row) => row.number },
  { header: 'Reference', value: (row) => row.reference },
  { header: 'Date', value: (row) => row.documentDate },
  { header: 'Due date', value: (row) => row.dueDate },
  { header: 'Total', value: (row) => row.total, numeric: true },
  { header: 'Paid', value: (row) => row.paid, numeric: true },
  { header: 'Balance', value: (row) => row.balance, numeric: true },
  { header: 'Days overdue', value: (row) => row.daysOverdue, numeric: true },
  { header: 'Ageing', value: (row) => row.bucket },
  { header: 'On account', value: (row) => row.onAccount, numeric: true },
  { header: 'Net', value: (row) => row.net, numeric: true },
];

function exportRows(report: OutstandingExport): ExportRow[] {
  const items = report.rows.map((row): ExportRow => ({
    partyCode: row.partyCode,
    party: row.partyName,
    entry: LEDGER_ENTRY_TYPES[row.entryType],
    number: row.number,
    reference: row.reference,
    documentDate: row.documentDate,
    dueDate: row.dueDate,
    total: row.total,
    paid: row.paid,
    balance: row.balance,
    daysOverdue: row.daysOverdue,
    bucket: AGEING_BUCKETS[row.bucket],
    onAccount: null,
    net: null,
  }));
  const parties = report.parties.map((party): ExportRow => ({
    partyCode: party.partyCode,
    party: party.partyName,
    entry: 'Party total',
    number: null,
    reference: null,
    documentDate: null,
    dueDate: null,
    total: null,
    paid: null,
    balance: party.balance,
    daysOverdue: null,
    bucket: Object.entries(party.buckets)
      .map(([key, amount]) => `${AGEING_BUCKETS[key as keyof typeof AGEING_BUCKETS]} ${amount}`)
      .join('; '),
    onAccount: party.onAccount,
    net: party.net,
  }));
  return [...items, ...parties];
}

export const outstandingRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'accounts.outstanding.view' } },
      schema: {
        querystring: outstandingQuerySchema,
        response: { 200: outstandingResponseSchema },
      },
    },
    (request) => outstandingPage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/export`,
    {
      config: { access: { permission: 'accounts.outstanding.export' } },
      schema: { querystring: outstandingQuerySchema },
    },
    async (request, reply) => {
      const report = await exportOutstanding(serviceContext(request), request.query);
      const side = request.query.partyType === 'CUSTOMER' ? 'receivable' : 'payable';
      const xlsx = await toXlsx(EXPORT_COLUMNS, exportRows(report), 'Outstanding');
      return sendXlsx(reply, xlsxFileName(`outstanding-${side}-as-of-${report.asOf}`), xlsx);
    },
  );

  done();
};
