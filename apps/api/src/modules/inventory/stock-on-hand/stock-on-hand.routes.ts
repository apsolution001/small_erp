/**
 * Stock on Hand report routes (contract `inventory/inventory.ts`, permissions
 * `inventory.stockOnHand.*`).
 *
 *   GET /api/inventory/stock-on-hand          item × warehouse quantities, paged  .view
 *   GET /api/inventory/stock-on-hand/export   Excel (.xlsx) of all rows of the filters      .export
 */
import {
  API_BASE_PATH,
  ITEM_TYPES,
  stockOnHandQuerySchema,
  stockOnHandResponseSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { sendXlsx, toXlsx, xlsxFileName, type XlsxColumn } from '../../../core/export/xlsx.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import type { StockOnHandRow } from './stock-on-hand.repo.js';
import { exportStockOnHand, stockOnHandPage } from './stock-on-hand.service.js';

const BASE = `${API_BASE_PATH}/inventory/stock-on-hand`;

const EXPORT_COLUMNS: readonly XlsxColumn<StockOnHandRow>[] = [
  { header: 'Item code', value: (row) => row.itemCode },
  { header: 'Item name', value: (row) => row.itemName },
  { header: 'Item type', value: (row) => ITEM_TYPES[row.itemType] },
  { header: 'Warehouse', value: (row) => `${row.warehouseCode} ${row.warehouseName}` },
  { header: 'Bin', value: (row) => row.binCode },
  { header: 'Quantity', value: (row) => row.qty, numeric: true },
  { header: 'Unit', value: (row) => row.uomCode },
  { header: 'Reorder level', value: (row) => row.reorderLevel, numeric: true },
  { header: 'Maximum stock level', value: (row) => row.maxStockLevel, numeric: true },
  { header: 'Below reorder level', value: (row) => row.belowReorder },
  { header: 'Above maximum stock level', value: (row) => row.aboveMaximum },
];

export const stockOnHandRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'inventory.stockOnHand.view' } },
      schema: {
        querystring: stockOnHandQuerySchema,
        response: { 200: stockOnHandResponseSchema },
      },
    },
    (request) => stockOnHandPage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/export`,
    {
      config: { access: { permission: 'inventory.stockOnHand.export' } },
      schema: { querystring: stockOnHandQuerySchema },
    },
    async (request, reply) => {
      const rows = await exportStockOnHand(serviceContext(request), request.query);
      return sendXlsx(
        reply,
        xlsxFileName('stock-on-hand'),
        await toXlsx(EXPORT_COLUMNS, rows, 'Stock on hand'),
      );
    },
  );

  done();
};
