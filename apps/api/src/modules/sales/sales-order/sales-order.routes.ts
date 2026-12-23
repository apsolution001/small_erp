/**
 * Sales order routes (contract `sales/sales-order.ts`, permissions `sales.order.*`). Each route
 * declares its access, validates with the shared Zod schemas and calls the service.
 *
 *   GET    /api/sales/orders              list (paged, search, filters, sort)      sales.order.view
 *   GET    /api/sales/orders/export       Excel of all pages of the filters        sales.order.export
 *   GET    /api/sales/orders/:id          one order with its lines                 sales.order.view
 *   GET    /api/sales/orders/:id/pending  lines still to deliver (new challan)     sales.order.view
 *   POST   /api/sales/orders              create a DRAFT (posted at once*)          sales.order.create
 *   PATCH  /api/sales/orders/:id          update a DRAFT (full input)*             sales.order.edit
 *   DELETE /api/sales/orders/:id          delete a DRAFT                           sales.order.edit
 *   POST   /api/sales/orders/:id/post     DRAFT → CONFIRMED, number assigned       sales.order.post
 *   POST   /api/sales/orders/:id/cancel   CONFIRMED → CANCELLED (nothing delivered) sales.order.cancel
 *
 * (*) When the company does not require posting sales orders, POST and PATCH answer a CONFIRMED order
 * and PATCH also takes a CONFIRMED one that is still `editable`. Only create / edit is needed.
 *
 * Deleting a draft uses `edit`: the permission registry has no `delete` action for documents, and
 * a draft is the creator's work in progress.
 */
import {
  API_BASE_PATH,
  idParamsSchema,
  salesOrderInputSchema,
  salesOrderListQuerySchema,
  salesOrderListResponseSchema,
  salesOrderPendingQuerySchema,
  salesOrderPendingSchema,
  salesOrderSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { sendXlsx, toXlsx, xlsxFileName, type XlsxColumn } from '../../../core/export/xlsx.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import type { SalesOrderHeaderRow } from './sales-order.repo.js';
import {
  cancelSalesOrder,
  createSalesOrder,
  deleteSalesOrder,
  exportSalesOrders,
  getSalesOrder,
  getSalesOrderPending,
  listSalesOrderPage,
  postSalesOrder,
  salesOrderStatusLabel,
  updateSalesOrder,
} from './sales-order.service.js';

const BASE = `${API_BASE_PATH}/sales/orders`;

const EXPORT_COLUMNS: readonly XlsxColumn<SalesOrderHeaderRow>[] = [
  { header: 'Number', value: (row) => row.number ?? 'Draft' },
  { header: 'Date', value: (row) => row.documentDate },
  { header: 'Customer code', value: (row) => row.customerCode },
  { header: 'Customer', value: (row) => row.customerName },
  { header: 'Status', value: (row) => salesOrderStatusLabel(row.status) },
  { header: 'Quotation', value: (row) => row.quotationNumber },
  { header: 'Customer PO no.', value: (row) => row.customerPoNo },
  { header: 'Customer PO date', value: (row) => row.customerPoDate },
  { header: 'Expected delivery', value: (row) => row.expectedDeliveryDate },
  { header: 'Payment term', value: (row) => row.paymentTermName },
  { header: 'GST', value: (row) => (row.taxMode === 'INTRA' ? 'CGST + SGST' : 'IGST') },
  { header: 'Taxable', value: (row) => row.taxableTotal, numeric: true },
  { header: 'CGST', value: (row) => row.cgstTotal, numeric: true },
  { header: 'SGST', value: (row) => row.sgstTotal, numeric: true },
  { header: 'IGST', value: (row) => row.igstTotal, numeric: true },
  { header: 'Total', value: (row) => row.grandTotal, numeric: true },
];

export const salesOrderRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'sales.order.view' } },
      schema: {
        querystring: salesOrderListQuerySchema,
        response: { 200: salesOrderListResponseSchema },
      },
    },
    (request) => listSalesOrderPage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/export`,
    {
      config: { access: { permission: 'sales.order.export' } },
      schema: { querystring: salesOrderListQuerySchema },
    },
    async (request, reply) => {
      const rows = await exportSalesOrders(serviceContext(request), request.query);
      const xlsx = await toXlsx(EXPORT_COLUMNS, rows, 'Sales orders');
      return sendXlsx(reply, xlsxFileName('sales-orders'), xlsx);
    },
  );

  routes.get(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'sales.order.view' } },
      schema: { params: idParamsSchema, response: { 200: salesOrderSchema } },
    },
    (request) => getSalesOrder(serviceContext(request), request.params.id),
  );

  routes.get(
    `${BASE}/:id/pending`,
    {
      config: { access: { permission: 'sales.order.view' } },
      schema: {
        params: idParamsSchema,
        querystring: salesOrderPendingQuerySchema,
        response: { 200: salesOrderPendingSchema },
      },
    },
    (request) =>
      getSalesOrderPending(
        serviceContext(request),
        request.params.id,
        request.query.exceptChallanId ?? null,
      ),
  );

  routes.post(
    BASE,
    {
      config: { access: { permission: 'sales.order.create' } },
      schema: { body: salesOrderInputSchema, response: { 201: salesOrderSchema } },
    },
    async (request, reply) => {
      const created = await createSalesOrder(serviceContext(request), request.body);
      return reply.code(201).send(created);
    },
  );

  routes.patch(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'sales.order.edit' } },
      schema: {
        params: idParamsSchema,
        body: salesOrderInputSchema,
        response: { 200: salesOrderSchema },
      },
    },
    (request) => updateSalesOrder(serviceContext(request), request.params.id, request.body),
  );

  routes.delete(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'sales.order.edit' } },
      schema: { params: idParamsSchema },
    },
    async (request, reply) => {
      await deleteSalesOrder(serviceContext(request), request.params.id);
      return reply.code(204).send();
    },
  );

  routes.post(
    `${BASE}/:id/post`,
    {
      config: { access: { permission: 'sales.order.post' } },
      schema: { params: idParamsSchema, response: { 200: salesOrderSchema } },
    },
    (request) => postSalesOrder(serviceContext(request), request.params.id),
  );

  routes.post(
    `${BASE}/:id/cancel`,
    {
      config: { access: { permission: 'sales.order.cancel' } },
      schema: { params: idParamsSchema, response: { 200: salesOrderSchema } },
    },
    (request) => cancelSalesOrder(serviceContext(request), request.params.id),
  );

  done();
};
