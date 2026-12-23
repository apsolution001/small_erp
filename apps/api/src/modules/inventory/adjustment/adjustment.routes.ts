/**
 * Stock Adjustment routes (contract `inventory/inventory.ts`, permissions `inventory.adjustment.*`).
 * Each route declares its access, validates with the shared Zod schemas and calls the service.
 *
 *   GET    /api/inventory/adjustments              list (paged, filters)           .view
 *   GET    /api/inventory/adjustments/export       Excel (.xlsx) of all pages of the filters .export
 *   GET    /api/inventory/adjustments/:id          one document with its lines     .view
 *   POST   /api/inventory/adjustments              create a draft                  .create
 *   PATCH  /api/inventory/adjustments/:id          replace a draft (full input)    .edit
 *   DELETE /api/inventory/adjustments/:id          delete a draft                  .edit
 *   POST   /api/inventory/adjustments/:id/post     number + stock IN / OUT         .post
 *   POST   /api/inventory/adjustments/:id/cancel   reverse the stock               .cancel
 *
 * Deleting a draft is draft work, so it needs `.edit` (documents have no delete action).
 */
import {
  ADJUSTMENT_REASONS,
  API_BASE_PATH,
  DOCUMENT_STATUSES,
  idParamsSchema,
  stockAdjustmentInputSchema,
  stockAdjustmentListQuerySchema,
  stockAdjustmentListResponseSchema,
  stockAdjustmentSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { sendXlsx, toXlsx, xlsxFileName, type XlsxColumn } from '../../../core/export/xlsx.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import type { AdjustmentHeaderRow } from './adjustment.repo.js';
import {
  cancelAdjustment,
  createAdjustment,
  deleteAdjustmentDraft,
  exportAdjustments,
  getAdjustment,
  listAdjustmentPage,
  postAdjustment,
  updateAdjustmentDraft,
} from './adjustment.service.js';

const BASE = `${API_BASE_PATH}/inventory/adjustments`;

const EXPORT_COLUMNS: readonly XlsxColumn<AdjustmentHeaderRow>[] = [
  { header: 'Number', value: (row) => row.number },
  { header: 'Date', value: (row) => row.documentDate },
  { header: 'Warehouse', value: (row) => `${row.warehouseCode} ${row.warehouseName}` },
  { header: 'Reason', value: (row) => ADJUSTMENT_REASONS[row.reason] },
  { header: 'Status', value: (row) => DOCUMENT_STATUSES[row.status] },
  { header: 'Notes', value: (row) => row.notes },
];

export const stockAdjustmentRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'inventory.adjustment.view' } },
      schema: {
        querystring: stockAdjustmentListQuerySchema,
        response: { 200: stockAdjustmentListResponseSchema },
      },
    },
    (request) => listAdjustmentPage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/export`,
    {
      config: { access: { permission: 'inventory.adjustment.export' } },
      schema: { querystring: stockAdjustmentListQuerySchema },
    },
    async (request, reply) => {
      const rows = await exportAdjustments(serviceContext(request), request.query);
      return sendXlsx(
        reply,
        xlsxFileName('stock-adjustments'),
        await toXlsx(EXPORT_COLUMNS, rows, 'Stock adjustments'),
      );
    },
  );

  routes.get(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'inventory.adjustment.view' } },
      schema: { params: idParamsSchema, response: { 200: stockAdjustmentSchema } },
    },
    (request) => getAdjustment(serviceContext(request), request.params.id),
  );

  routes.post(
    BASE,
    {
      config: { access: { permission: 'inventory.adjustment.create' } },
      schema: { body: stockAdjustmentInputSchema, response: { 201: stockAdjustmentSchema } },
    },
    async (request, reply) => {
      const created = await createAdjustment(serviceContext(request), request.body);
      return reply.code(201).send(created);
    },
  );

  routes.patch(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'inventory.adjustment.edit' } },
      schema: {
        params: idParamsSchema,
        body: stockAdjustmentInputSchema,
        response: { 200: stockAdjustmentSchema },
      },
    },
    (request) => updateAdjustmentDraft(serviceContext(request), request.params.id, request.body),
  );

  routes.delete(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'inventory.adjustment.edit' } },
      schema: { params: idParamsSchema },
    },
    async (request, reply) => {
      await deleteAdjustmentDraft(serviceContext(request), request.params.id);
      return reply.code(204).send();
    },
  );

  routes.post(
    `${BASE}/:id/post`,
    {
      config: { access: { permission: 'inventory.adjustment.post' } },
      schema: { params: idParamsSchema, response: { 200: stockAdjustmentSchema } },
    },
    (request) => postAdjustment(serviceContext(request), request.params.id),
  );

  routes.post(
    `${BASE}/:id/cancel`,
    {
      config: { access: { permission: 'inventory.adjustment.cancel' } },
      schema: { params: idParamsSchema, response: { 200: stockAdjustmentSchema } },
    },
    (request) => cancelAdjustment(serviceContext(request), request.params.id),
  );

  done();
};
