/**
 * Party Ledger report routes (contract `accounts/reports.ts`, permissions `accounts.ledger.*`).
 *
 *   GET /api/accounts/ledger          one party's rows, paged, running balance   .view
 *   GET /api/accounts/ledger/export   Excel (.xlsx) of all rows of the range     .export
 *
 * The sheet starts with a "Balance before the range" row, then one row per entry, and ends with a
 * "Closing balance" row. Debit, credit, TDS and balance are number cells.
 */
import {
  API_BASE_PATH,
  LEDGER_ENTRY_TYPES,
  partyLedgerQuerySchema,
  partyLedgerResponseSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { sendXlsx, toXlsx, xlsxFileName, type XlsxColumn } from '../../../core/export/xlsx.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import { exportPartyLedger, partyLedgerPage, type LedgerExport } from './ledger.service.js';

const BASE = `${API_BASE_PATH}/accounts/ledger`;

interface ExportRow {
  date: string;
  entry: string;
  number: string | null;
  reference: string | null;
  debit: string | null;
  credit: string | null;
  tds: string | null;
  balance: string;
}

const EXPORT_COLUMNS: readonly XlsxColumn<ExportRow>[] = [
  { header: 'Date', value: (row) => row.date },
  { header: 'Entry', value: (row) => row.entry },
  { header: 'Number', value: (row) => row.number },
  { header: 'Reference', value: (row) => row.reference },
  { header: 'Debit', value: (row) => row.debit, numeric: true },
  { header: 'Credit', value: (row) => row.credit, numeric: true },
  { header: 'TDS', value: (row) => row.tds, numeric: true },
  { header: 'Balance', value: (row) => row.balance, numeric: true },
];

function summaryRow(date: string, entry: string, balance: string): ExportRow {
  return {
    date,
    entry,
    number: null,
    reference: null,
    debit: null,
    credit: null,
    tds: null,
    balance,
  };
}

function exportRows(report: LedgerExport): ExportRow[] {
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
      const xlsx = await toXlsx(EXPORT_COLUMNS, exportRows(report), 'Ledger');
      return sendXlsx(reply, xlsxFileName(`ledger-${report.party.code}`), xlsx);
    },
  );

  done();
};
