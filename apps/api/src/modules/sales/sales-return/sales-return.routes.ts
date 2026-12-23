/**
 * Sales return routes (contract `sales/sales-return.ts`, permissions `sales.return.*`). Each route
 * declares its access, validates with the shared Zod schemas and calls the service.
 *
 *   GET    /api/sales/returns             list (paged, filters, search, sort)  sales.return.view
 *   GET    /api/sales/returns/export      Excel of all pages of the filters   sales.return.export
 *   GET    /api/sales/returns/:id         one return with its lines            sales.return.view
 *   POST   /api/sales/returns             create a DRAFT                       sales.return.create
 *   PATCH  /api/sales/returns/:id         edit a DRAFT (full input)            sales.return.edit
 *   DELETE /api/sales/returns/:id         delete a DRAFT (204)                 sales.return.edit
 *   POST   /api/sales/returns/:id/post    post: SRT number, stock IN           sales.return.post
 *   POST   /api/sales/returns/:id/cancel  cancel: stock back OUT               sales.return.cancel
 *
 * Deleting a draft is part of draft editing ("draft (create/edit)" in the permission registry), so
 * it needs `sales.return.edit`.
 */
import {
  API_BASE_PATH,
  DOCUMENT_STATUSES,
  idParamsSchema,
  salesReturnInputSchema,
  salesReturnListQuerySchema,
  salesReturnListResponseSchema,
  salesReturnSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { sendXlsx, toXlsx, xlsxFileName, type XlsxColumn } from '../../../core/export/xlsx.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import type { SalesReturnRow } from './sales-return.repo.js';
import {
  cancelSalesReturn,
  createSalesReturn,
  deleteSalesReturnDraft,
  exportSalesReturns,
  getSalesReturn,
  listSalesReturnPage,
  postSalesReturn,
  updateSalesReturnDraft,
} from './sales-return.service.js';

const BASE = `${API_BASE_PATH}/sales/returns`;

const EXPORT_COLUMNS: readonly XlsxColumn<SalesReturnRow>[] = [
  { header: 'Number', value: (row) => row.number },
  { header: 'Date', value: (row) => row.documentDate },
  { header: 'Status', value: (row) => DOCUMENT_STATUSES[row.status] },
  { header: 'Customer code', value: (row) => row.customerCode },
  { header: 'Customer', value: (row) => row.customerName },
  { header: 'Delivery challan', value: (row) => row.deliveryChallanNumber },
  { header: 'Warehouse', value: (row) => row.warehouseName },
  { header: 'Reason', value: (row) => row.reason },
];

export const salesReturnRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'sales.return.view' } },
      schema: {
        querystring: salesReturnListQuerySchema,
        response: { 200: salesReturnListResponseSchema },
      },
    },
    (request) => listSalesReturnPage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/export`,
    {
      config: { access: { permission: 'sales.return.export' } },
      schema: { querystring: salesReturnListQuerySchema },
    },
    async (request, reply) => {
      const rows = await exportSalesReturns(serviceContext(request), request.query);
      const xlsx = await toXlsx(EXPORT_COLUMNS, rows, 'Sales returns');
      return sendXlsx(reply, xlsxFileName('sales-returns'), xlsx);
    },
  );

  routes.get(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'sales.return.view' } },
      schema: { params: idParamsSchema, response: { 200: salesReturnSchema } },
    },
    (request) => getSalesReturn(serviceContext(request), request.params.id),
  );

  routes.post(
    BASE,
    {
      config: { access: { permission: 'sales.return.create' } },
      schema: { body: salesReturnInputSchema, response: { 201: salesReturnSchema } },
    },
    async (request, reply) => {
      const created = await createSalesReturn(serviceContext(request), request.body);
      return reply.code(201).send(created);
    },
  );

  routes.patch(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'sales.return.edit' } },
      schema: {
        params: idParamsSchema,
        body: salesReturnInputSchema,
        response: { 200: salesReturnSchema },
      },
    },
    (request) => updateSalesReturnDraft(serviceContext(request), request.params.id, request.body),
  );

  routes.delete(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'sales.return.edit' } },
      schema: { params: idParamsSchema },
    },
    async (request, reply) => {
      await deleteSalesReturnDraft(serviceContext(request), request.params.id);
      return reply.code(204).send();
    },
  );

  routes.post(
    `${BASE}/:id/post`,
    {
      config: { access: { permission: 'sales.return.post' } },
      schema: { params: idParamsSchema, response: { 200: salesReturnSchema } },
    },
    (request) => postSalesReturn(serviceContext(request), request.params.id),
  );

  routes.post(
    `${BASE}/:id/cancel`,
    {
      config: { access: { permission: 'sales.return.cancel' } },
      schema: { params: idParamsSchema, response: { 200: salesReturnSchema } },
    },
    (request) => cancelSalesReturn(serviceContext(request), request.params.id),
  );

  done();
};
