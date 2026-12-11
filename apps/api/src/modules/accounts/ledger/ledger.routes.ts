/**
 * Party Ledger report routes (contract `accounts/reports.ts`, permissions `accounts.ledger.*`).
 *
 *   GET /api/accounts/ledger          one party's rows, paged, running balance   .view
 *   GET /api/accounts/ledger/export   CSV of all rows of the range               .export
 *
 * The CSV starts with an "Opening balance" row (the balance before the range), then one row per
 * entry, and ends with a "Closing balance" row.
 */
import {
  API_BASE_PATH,
  LEDGER_ENTRY_TYPES,
  partyLedgerQuerySchema,
  partyLedgerResponseSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { csvFileName, sendCsv, toCsv, type CsvColumn } from '../../../core/export/csv.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import { exportPartyLedger, partyLedgerPage, type LedgerExport } from './ledger.service.js';

const BASE = `${API_BASE_PATH}/accounts/ledger`;

interface CsvRow {
  date: string;
  entry: string;
  number: string | null;
  reference: string | null;
  debit: string;
  credit: string;
  tds: string;
  balance: string;
}

const CSV_COLUMNS: readonly CsvColumn<CsvRow>[] = [
  { header: 'Date', value: (row) => row.date },
  { header: 'Entry', value: (row) => row.entry },
  { header: 'Number', value: (row) => row.number },
  { header: 'Reference', value: (row) => row.reference },
  { header: 'Debit', value: (row) => row.debit },
  { header: 'Credit', value: (row) => row.credit },
  { header: 'TDS', value: (row) => row.tds },
  { header: 'Balance', value: (row) => row.balance },
];

function summaryRow(date: string, entry: string, balance: string): CsvRow {
  return { date, entry, number: null, reference: null, debit: '', credit: '', tds: '', balance };
}

function csvRows(report: LedgerExport): CsvRow[] {
  return [
    summaryRow(report.dateFrom ?? '', 'Balance before the range', report.openingBalance),
    ...report.rows.map((row) => ({
      date: row.date,
      entry: LEDGER_ENTRY_TYPES[row.entryType],
      number: row.number,
      reference: row.reference,
      debit: row.debit,
      credit: row.credit,
      tds: row.tds,
      balance: row.balance,
    })),
    summaryRow('', 'Closing balance', report.closingBalance),
  ];
}

export const partyLedgerRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'accounts.ledger.view' } },
      schema: {
        querystring: partyLedgerQuerySchema,
        response: { 200: partyLedgerResponseSchema },
      },
    },
    (request) => partyLedgerPage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/export`,
    {
      config: { access: { permission: 'accounts.ledger.export' } },
      schema: { querystring: partyLedgerQuerySchema },
    },
    async (request, reply) => {
      const report = await exportPartyLedger(serviceContext(request), request.query);
      const fileName = csvFileName(`ledger-${report.party.code}`);
      return sendCsv(reply, fileName, toCsv(CSV_COLUMNS, csvRows(report)));
    },
  );

  done();
};
