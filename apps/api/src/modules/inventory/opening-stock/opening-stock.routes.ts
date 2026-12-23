/**
 * Opening Stock routes (contract `inventory/inventory.ts`, permissions `inventory.openingStock.*`).
 * Each route declares its access, validates with the shared Zod schemas and calls the service.
 *
 *   GET    /api/inventory/opening-stock              list (paged, filters)           .view
 *   GET    /api/inventory/opening-stock/export       Excel (.xlsx) of all pages of the filters .export
 *   GET    /api/inventory/opening-stock/:id          one document with its lines     .view
 *   POST   /api/inventory/opening-stock              create a draft                  .create
 *   PATCH  /api/inventory/opening-stock/:id          replace a draft (full input)    .edit
 *   DELETE /api/inventory/opening-stock/:id          delete a draft                  .edit
 *   POST   /api/inventory/opening-stock/:id/post     number + stock IN               .post
 *   POST   /api/inventory/opening-stock/:id/cancel   reverse the stock               .cancel
 *
 * Deleting a draft is draft work, so it needs `.edit` (documents have no delete action:
 * "draft (create/edit), post, cancel, export").
 */
import {
  API_BASE_PATH,
  DOCUMENT_STATUSES,
  idParamsSchema,
  openingStockInputSchema,
  openingStockListQuerySchema,
  openingStockListResponseSchema,
  openingStockSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { sendXlsx, toXlsx, xlsxFileName, type XlsxColumn } from '../../../core/export/xlsx.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import type { OpeningStockHeaderRow } from './opening-stock.repo.js';
import {
  cancelOpeningStock,
  createOpeningStock,
  deleteOpeningStockDraft,
  exportOpeningStocks,
  getOpeningStock,
  listOpeningStockPage,
  postOpeningStock,
  updateOpeningStockDraft,
} from './opening-stock.service.js';

const BASE = `${API_BASE_PATH}/inventory/opening-stock`;

const EXPORT_COLUMNS: readonly XlsxColumn<OpeningStockHeaderRow>[] = [
  { header: 'Number', value: (row) => row.number },
  { header: 'Date', value: (row) => row.documentDate },
  { header: 'Warehouse', value: (row) => `${row.warehouseCode} ${row.warehouseName}` },
  { header: 'Status', value: (row) => DOCUMENT_STATUSES[row.status] },
  { header: 'Notes', value: (row) => row.notes },
];

export const openingStockRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'inventory.openingStock.view' } },
      schema: {
        querystring: openingStockListQuerySchema,
        response: { 200: openingStockListResponseSchema },
      },
    },
    (request) => listOpeningStockPage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/export`,
    {
      config: { access: { permission: 'inventory.openingStock.export' } },
      schema: { querystring: openingStockListQuerySchema },
    },
    async (request, reply) => {
      const rows = await exportOpeningStocks(serviceContext(request), request.query);
      return sendXlsx(
        reply,
        xlsxFileName('opening-stock'),
        await toXlsx(EXPORT_COLUMNS, rows, 'Opening stock'),
      );
    },
  );

  routes.get(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'inventory.openingStock.view' } },
      schema: { params: idParamsSchema, response: { 200: openingStockSchema } },
    },
    (request) => getOpeningStock(serviceContext(request), request.params.id),
  );

  routes.post(
    BASE,
    {
      config: { access: { permission: 'inventory.openingStock.create' } },
      schema: { body: openingStockInputSchema, response: { 201: openingStockSchema } },
    },
    async (request, reply) => {
      const created = await createOpeningStock(serviceContext(request), request.body);
      return reply.code(201).send(created);
    },
  );

  routes.patch(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'inventory.openingStock.edit' } },
      schema: {
        params: idParamsSchema,
        body: openingStockInputSchema,
        response: { 200: openingStockSchema },
      },
    },
    (request) => updateOpeningStockDraft(serviceContext(request), request.params.id, request.body),
  );

  routes.delete(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'inventory.openingStock.edit' } },
      schema: { params: idParamsSchema },
    },
    async (request, reply) => {
      await deleteOpeningStockDraft(serviceContext(request), request.params.id);
      return reply.code(204).send();
    },
  );

  routes.post(
    `${BASE}/:id/post`,
    {
      config: { access: { permission: 'inventory.openingStock.post' } },
      schema: { params: idParamsSchema, response: { 200: openingStockSchema } },
    },
    (request) => postOpeningStock(serviceContext(request), request.params.id),
  );

  routes.post(
    `${BASE}/:id/cancel`,
    {
      config: { access: { permission: 'inventory.openingStock.cancel' } },
      schema: { params: idParamsSchema, response: { 200: openingStockSchema } },
    },
    (request) => cancelOpeningStock(serviceContext(request), request.params.id),
  );

  done();
};
