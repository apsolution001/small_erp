/**
 * Stock Ledger report routes (contract `inventory/inventory.ts`, permissions
 * `inventory.stockLedger.*`).
 *
 *   GET /api/inventory/stock-ledger          one item's rows, paged, running balance  .view
 *   GET /api/inventory/stock-ledger/export   Excel (.xlsx) of all rows of the filters  .export
 *
 * The sheet starts with an "Opening balance" row (the balance before the range), then one row per
 * ledger row, oldest first unless `dir=desc`.
 */
import { API_BASE_PATH, stockLedgerQuerySchema, stockLedgerResponseSchema } from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { sendXlsx, toXlsx, xlsxFileName, type XlsxColumn } from '../../../core/export/xlsx.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import {
  documentTypeLabel,
  exportStockLedger,
  stockLedgerPage,
  type StockLedgerExport,
} from './stock-ledger.service.js';

const BASE = `${API_BASE_PATH}/inventory/stock-ledger`;

interface ExportRow {
  date: string;
  document: string;
  number: string | null;
  warehouse: string;
  bin: string;
  qtyIn: string | null;
  qtyOut: string | null;
  balance: string;
}

const EXPORT_COLUMNS: readonly XlsxColumn<ExportRow>[] = [
  { header: 'Date', value: (row) => row.date },
  { header: 'Document', value: (row) => row.document },
  { header: 'Number', value: (row) => row.number },
  { header: 'Warehouse', value: (row) => row.warehouse },
  { header: 'Bin', value: (row) => row.bin },
  { header: 'In', value: (row) => row.qtyIn, numeric: true },
  { header: 'Out', value: (row) => row.qtyOut, numeric: true },
  { header: 'Balance', value: (row) => row.balance, numeric: true },
];

function exportRows(report: StockLedgerExport): ExportRow[] {
  const opening: ExportRow = {
    date: report.filter.dateFrom ?? '',
    document: 'Opening balance',
    number: null,
    warehouse: '',
    bin: '',
    qtyIn: null,
    qtyOut: null,
    balance: report.openingBalance,
  };
  return [
    opening,
    ...report.rows.map((row) => ({
      date: row.postingDate,
      document: documentTypeLabel(row.documentType),
      number: row.documentNumber,
      warehouse: `${row.warehouseCode} ${row.warehouseName}`,
      bin: row.binCode ?? '',
      qtyIn: row.qtyIn,
      qtyOut: row.qtyOut,
      balance: row.balance,
    })),
  ];
}

export const stockLedgerRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'inventory.stockLedger.view' } },
      schema: {
        querystring: stockLedgerQuerySchema,
        response: { 200: stockLedgerResponseSchema },
      },
    },
    (request) => stockLedgerPage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/export`,
    {
      config: { access: { permission: 'inventory.stockLedger.export' } },
      schema: { querystring: stockLedgerQuerySchema },
    },
    async (request, reply) => {
      const report = await exportStockLedger(serviceContext(request), request.query);
      const fileName = xlsxFileName(`stock-ledger-${report.item.code}`);
      return sendXlsx(
        reply,
        fileName,
        await toXlsx(EXPORT_COLUMNS, exportRows(report), 'Stock ledger'),
      );
    },
  );

  done();
};
