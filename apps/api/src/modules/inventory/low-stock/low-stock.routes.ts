/**
 * Low Stock report routes (contract `inventory/inventory.ts`, permissions `inventory.lowStock.*`).
 *
 *   GET /api/inventory/low-stock          items below their reorder level, paged  .view
 *   GET /api/inventory/low-stock/count    how many (menu badge)                    .view
 *   GET /api/inventory/low-stock/export   Excel (.xlsx) of all rows of the search   .export
 */
import {
  API_BASE_PATH,
  lowStockCountSchema,
  lowStockQuerySchema,
  lowStockResponseSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { sendXlsx, toXlsx, xlsxFileName, type XlsxColumn } from '../../../core/export/xlsx.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import type { LowStockRow } from './low-stock.repo.js';
import { exportLowStock, lowStockCount, lowStockPage } from './low-stock.service.js';

const BASE = `${API_BASE_PATH}/inventory/low-stock`;

const EXPORT_COLUMNS: readonly XlsxColumn<LowStockRow>[] = [
  { header: 'Item code', value: (row) => row.itemCode },
  { header: 'Item name', value: (row) => row.itemName },
  { header: 'Unit', value: (row) => row.uomCode },
  { header: 'Total stock', value: (row) => row.totalQty, numeric: true },
  { header: 'Reorder level', value: (row) => row.reorderLevel, numeric: true },
  { header: 'Shortage', value: (row) => row.shortage, numeric: true },
  { header: 'Supplier code', value: (row) => row.supplierCode },
  { header: 'Supplier name', value: (row) => row.supplierName },
  { header: 'Delivery days from supplier', value: (row) => row.leadTimeDays, numeric: true },
  { header: 'Minimum order quantity', value: (row) => row.minOrderQty, numeric: true },
];

export const lowStockRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'inventory.lowStock.view' } },
      schema: { querystring: lowStockQuerySchema, response: { 200: lowStockResponseSchema } },
    },
    (request) => lowStockPage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/count`,
    {
      // Not 'authenticated': the badge reveals stock information, so it needs the report's view.
      config: { access: { permission: 'inventory.lowStock.view' } },
      schema: { response: { 200: lowStockCountSchema } },
    },
    (request) => lowStockCount(serviceContext(request)),
  );

  routes.get(
    `${BASE}/export`,
    {
      config: { access: { permission: 'inventory.lowStock.export' } },
      schema: { querystring: lowStockQuerySchema },
    },
    async (request, reply) => {
      const rows = await exportLowStock(serviceContext(request), request.query);
      return sendXlsx(
        reply,
        xlsxFileName('low-stock'),
        await toXlsx(EXPORT_COLUMNS, rows, 'Low stock'),
      );
    },
  );

  done();
};
