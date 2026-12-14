/**
 * Outstanding report routes (contract `accounts/reports.ts`, permissions `accounts.outstanding.*`).
 *
 *   GET /api/accounts/outstanding          open items (paged) + party summary   .view
 *   GET /api/accounts/outstanding/export   CSV of every open item               .export
 *
 * The CSV lists every open item, then one "Party total" row per party (balance per ageing bucket,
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
import { csvFileName, sendCsv, toCsv, type CsvColumn } from '../../../core/export/csv.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import {
  exportOutstanding,
  outstandingPage,
  type OutstandingExport,
} from './outstanding.service.js';

const BASE = `${API_BASE_PATH}/accounts/outstanding`;

interface CsvRow {
  partyCode: string;
  party: string;
  entry: string;
  number: string | null;
  reference: string | null;
  documentDate: string;
  dueDate: string;
  total: string;
  paid: string;
  balance: string;
  daysOverdue: string;
  bucket: string;
  onAccount: string;
  net: string;
}

const CSV_COLUMNS: readonly CsvColumn<CsvRow>[] = [
  { header: 'Party code', value: (row) => row.partyCode },
  { header: 'Party', value: (row) => row.party },
  { header: 'Entry', value: (row) => row.entry },
  { header: 'Number', value: (row) => row.number },
  { header: 'Reference', value: (row) => row.reference },
  { header: 'Date', value: (row) => row.documentDate },
  { header: 'Due date', value: (row) => row.dueDate },
  { header: 'Total', value: (row) => row.total },
  { header: 'Paid', value: (row) => row.paid },
  { header: 'Balance', value: (row) => row.balance },
  { header: 'Days overdue', value: (row) => row.daysOverdue },
  { header: 'Ageing', value: (row) => row.bucket },
  { header: 'On account', value: (row) => row.onAccount },
  { header: 'Net', value: (row) => row.net },
];

function csvRows(report: OutstandingExport): CsvRow[] {
  const items = report.rows.map((row): CsvRow => ({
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
    daysOverdue: String(row.daysOverdue),
    bucket: AGEING_BUCKETS[row.bucket],
    onAccount: '',
    net: '',
  }));
  const parties = report.parties.map((party): CsvRow => ({
    partyCode: party.partyCode,
    party: party.partyName,
    entry: 'Party total',
    number: null,
    reference: null,
    documentDate: '',
    dueDate: '',
    total: '',
    paid: '',
    balance: party.balance,
    daysOverdue: '',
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
      const fileName = csvFileName(`outstanding-${side}-as-of-${report.asOf}`);
      return sendCsv(reply, fileName, toCsv(CSV_COLUMNS, csvRows(report)));
    },
  );

  done();
};
