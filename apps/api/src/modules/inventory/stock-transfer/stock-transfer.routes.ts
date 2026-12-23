/**
 * Stock Transfer routes (contract `inventory/stock-transfer.ts`, permissions
 * `inventory.stockTransfer.*`). Each route declares its access, validates with the shared Zod
 * schemas and calls the service.
 *
 *   GET    /api/inventory/stock-transfers              list (paged, filters)           .view
 *   GET    /api/inventory/stock-transfers/export       Excel (.xlsx) of all pages of the filters .export
 *   GET    /api/inventory/stock-transfers/:id          one document with its lines     .view
 *   POST   /api/inventory/stock-transfers              create a draft                  .create
 *   PATCH  /api/inventory/stock-transfers/:id          replace a draft (full input)    .edit
 *   DELETE /api/inventory/stock-transfers/:id          delete a draft                  .edit
 *   POST   /api/inventory/stock-transfers/:id/post     number + stock OUT / IN         .post
 *   POST   /api/inventory/stock-transfers/:id/cancel   reverse the stock               .cancel
 *
 * Deleting a draft is draft work, so it needs `.edit` (documents have no delete action).
 */
import {
  API_BASE_PATH,
  DOCUMENT_STATUSES,
  idParamsSchema,
  stockTransferInputSchema,
  stockTransferListQuerySchema,
  stockTransferListResponseSchema,
  stockTransferSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { sendXlsx, toXlsx, xlsxFileName, type XlsxColumn } from '../../../core/export/xlsx.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import type { TransferHeaderRow } from './stock-transfer.repo.js';
import {
  cancelTransfer,
  createTransfer,
  deleteTransferDraft,
  exportTransfers,
  getTransfer,
  listTransferPage,
  postTransfer,
  updateTransferDraft,
} from './stock-transfer.service.js';

const BASE = `${API_BASE_PATH}/inventory/stock-transfers`;

const EXPORT_COLUMNS: readonly XlsxColumn<TransferHeaderRow>[] = [
  { header: 'Number', value: (row) => row.number },
  { header: 'Date', value: (row) => row.documentDate },
  { header: 'From warehouse', value: (row) => `${row.fromWarehouseCode} ${row.fromWarehouseName}` },
  { header: 'To warehouse', value: (row) => `${row.toWarehouseCode} ${row.toWarehouseName}` },
  { header: 'Status', value: (row) => DOCUMENT_STATUSES[row.status] },
  { header: 'Notes', value: (row) => row.notes },
];

export const stockTransferRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'inventory.stockTransfer.view' } },
      schema: {
        querystring: stockTransferListQuerySchema,
        response: { 200: stockTransferListResponseSchema },
      },
    },
    (request) => listTransferPage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/export`,
    {
      config: { access: { permission: 'inventory.stockTransfer.export' } },
      schema: { querystring: stockTransferListQuerySchema },
    },
    async (request, reply) => {
      const rows = await exportTransfers(serviceContext(request), request.query);
      return sendXlsx(
        reply,
        xlsxFileName('stock-transfers'),
        await toXlsx(EXPORT_COLUMNS, rows, 'Stock transfers'),
      );
    },
  );

  routes.get(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'inventory.stockTransfer.view' } },
      schema: { params: idParamsSchema, response: { 200: stockTransferSchema } },
    },
    (request) => getTransfer(serviceContext(request), request.params.id),
  );

  routes.post(
    BASE,
    {
      config: { access: { permission: 'inventory.stockTransfer.create' } },
      schema: { body: stockTransferInputSchema, response: { 201: stockTransferSchema } },
    },
    async (request, reply) => {
      const created = await createTransfer(serviceContext(request), request.body);
      return reply.code(201).send(created);
    },
  );

  routes.patch(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'inventory.stockTransfer.edit' } },
      schema: {
        params: idParamsSchema,
        body: stockTransferInputSchema,
        response: { 200: stockTransferSchema },
      },
    },
    (request) => updateTransferDraft(serviceContext(request), request.params.id, request.body),
  );

  routes.delete(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'inventory.stockTransfer.edit' } },
      schema: { params: idParamsSchema },
    },
    async (request, reply) => {
      await deleteTransferDraft(serviceContext(request), request.params.id);
      return reply.code(204).send();
    },
  );

  routes.post(
    `${BASE}/:id/post`,
    {
      config: { access: { permission: 'inventory.stockTransfer.post' } },
      schema: { params: idParamsSchema, response: { 200: stockTransferSchema } },
    },
    (request) => postTransfer(serviceContext(request), request.params.id),
  );

  routes.post(
    `${BASE}/:id/cancel`,
    {
      config: { access: { permission: 'inventory.stockTransfer.cancel' } },
      schema: { params: idParamsSchema, response: { 200: stockTransferSchema } },
    },
    (request) => cancelTransfer(serviceContext(request), request.params.id),
  );

  done();
};
