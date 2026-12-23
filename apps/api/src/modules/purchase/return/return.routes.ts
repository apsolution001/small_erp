/**
 * Purchase Return routes (contract `purchase/purchase.ts`, permissions `purchase.return.*`). Each
 * route declares its access, validates with the shared Zod schemas and calls the service.
 *
 *   GET    /api/purchase/returns             list (paged, filters, search, sort)  purchase.return.view
 *   GET    /api/purchase/returns/export      Excel of all pages of the filters   purchase.return.export
 *   GET    /api/purchase/returns/:id         one return with its lines            purchase.return.view
 *   POST   /api/purchase/returns             create a DRAFT                       purchase.return.create
 *   PATCH  /api/purchase/returns/:id         edit a DRAFT (full input)            purchase.return.edit
 *   DELETE /api/purchase/returns/:id         delete a DRAFT (204)                 purchase.return.edit
 *   POST   /api/purchase/returns/:id/post    post: PRT number, stock OUT          purchase.return.post
 *   POST   /api/purchase/returns/:id/cancel  cancel: stock back IN                purchase.return.cancel
 *
 * Deleting a draft is part of draft editing ("draft (create/edit)" in the permission registry), so
 * it needs `purchase.return.edit`.
 */
import {
  API_BASE_PATH,
  idParamsSchema,
  purchaseReturnInputSchema,
  purchaseReturnListQuerySchema,
  purchaseReturnListResponseSchema,
  purchaseReturnSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { sendXlsx, toXlsx, xlsxFileName, type XlsxColumn } from '../../../core/export/xlsx.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import type { ReturnRow } from './return.repo.js';
import {
  cancelReturn,
  createReturn,
  deleteReturnDraft,
  exportReturns,
  getReturn,
  listReturnPage,
  postReturn,
  updateReturnDraft,
} from './return.service.js';

const BASE = `${API_BASE_PATH}/purchase/returns`;

const STATUS_LABEL = { DRAFT: 'Draft', POSTED: 'Posted', CANCELLED: 'Cancelled' } as const;

const EXPORT_COLUMNS: readonly XlsxColumn<ReturnRow>[] = [
  { header: 'Number', value: (row) => row.number },
  { header: 'Date', value: (row) => row.documentDate },
  { header: 'Status', value: (row) => STATUS_LABEL[row.status] },
  { header: 'Supplier code', value: (row) => row.supplierCode },
  { header: 'Supplier', value: (row) => row.supplierName },
  { header: 'Goods receipt', value: (row) => row.goodsReceiptNumber },
  { header: 'Warehouse', value: (row) => row.warehouseName },
  { header: 'Reason', value: (row) => row.reason },
];

export const purchaseReturnRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'purchase.return.view' } },
      schema: {
        querystring: purchaseReturnListQuerySchema,
        response: { 200: purchaseReturnListResponseSchema },
      },
    },
    (request) => listReturnPage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/export`,
    {
      config: { access: { permission: 'purchase.return.export' } },
      schema: { querystring: purchaseReturnListQuerySchema },
    },
    async (request, reply) => {
      const rows = await exportReturns(serviceContext(request), request.query);
      const xlsx = await toXlsx(EXPORT_COLUMNS, rows, 'Purchase returns');
      return sendXlsx(reply, xlsxFileName('purchase-returns'), xlsx);
    },
  );

  routes.get(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'purchase.return.view' } },
      schema: { params: idParamsSchema, response: { 200: purchaseReturnSchema } },
    },
    (request) => getReturn(serviceContext(request), request.params.id),
  );

  routes.post(
    BASE,
    {
      config: { access: { permission: 'purchase.return.create' } },
      schema: { body: purchaseReturnInputSchema, response: { 201: purchaseReturnSchema } },
    },
    async (request, reply) => {
      const created = await createReturn(serviceContext(request), request.body);
      return reply.code(201).send(created);
    },
  );

  routes.patch(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'purchase.return.edit' } },
      schema: {
        params: idParamsSchema,
        body: purchaseReturnInputSchema,
        response: { 200: purchaseReturnSchema },
      },
    },
    (request) => updateReturnDraft(serviceContext(request), request.params.id, request.body),
  );

  routes.delete(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'purchase.return.edit' } },
      schema: { params: idParamsSchema },
    },
    async (request, reply) => {
      await deleteReturnDraft(serviceContext(request), request.params.id);
      return reply.code(204).send();
    },
  );

  routes.post(
    `${BASE}/:id/post`,
    {
      config: { access: { permission: 'purchase.return.post' } },
      schema: { params: idParamsSchema, response: { 200: purchaseReturnSchema } },
    },
    (request) => postReturn(serviceContext(request), request.params.id),
  );

  routes.post(
    `${BASE}/:id/cancel`,
    {
      config: { access: { permission: 'purchase.return.cancel' } },
      schema: { params: idParamsSchema, response: { 200: purchaseReturnSchema } },
    },
    (request) => cancelReturn(serviceContext(request), request.params.id),
  );

  done();
};
