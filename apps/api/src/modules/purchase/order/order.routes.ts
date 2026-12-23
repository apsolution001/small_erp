/**
 * Purchase order routes (contract `purchase/purchase.ts`, permissions `purchase.order.*`). Each
 * route declares its access, validates with the shared Zod schemas and calls the service.
 *
 *   GET    /api/purchase/orders              list (paged, search, filters, sort)   purchase.order.view
 *   GET    /api/purchase/orders/export       Excel of all pages of the filters     purchase.order.export
 *   GET    /api/purchase/orders/:id          one PO with its lines                 purchase.order.view
 *   GET    /api/purchase/orders/:id/pending  lines still to receive (new GRN)      purchase.order.view
 *   POST   /api/purchase/orders              create a DRAFT                        purchase.order.create
 *   PATCH  /api/purchase/orders/:id          update a DRAFT (full input)           purchase.order.edit
 *   DELETE /api/purchase/orders/:id          delete a DRAFT                        purchase.order.edit
 *   POST   /api/purchase/orders/:id/post     DRAFT → SENT, number assigned         purchase.order.post
 *   POST   /api/purchase/orders/:id/cancel   SENT → CANCELLED                      purchase.order.cancel
 *   GET    /api/purchase/orders/:id/pdf      the PO as an A4 PDF (order-print.ts)  purchase.order.print
 *
 * Deleting a draft uses `edit`: the permission registry has no `delete` action for documents, and
 * a draft is the creator's work in progress.
 */
import {
  API_BASE_PATH,
  idParamsSchema,
  purchaseOrderInputSchema,
  purchaseOrderListQuerySchema,
  purchaseOrderListResponseSchema,
  purchaseOrderPendingSchema,
  purchaseOrderSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { sendXlsx, toXlsx, xlsxFileName, type XlsxColumn } from '../../../core/export/xlsx.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { sendPdf } from '../../../core/pdf/pdf.plugin.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import { printFilesOf } from '../../settings/company/company-print.js';
import { printPurchaseOrder } from './order-print.js';
import type { PurchaseOrderHeaderRow } from './order.repo.js';
import {
  cancelPurchaseOrder,
  createPurchaseOrder,
  deletePurchaseOrder,
  exportPurchaseOrders,
  getPurchaseOrder,
  getPurchaseOrderPending,
  listPurchaseOrderPage,
  postPurchaseOrder,
  purchaseOrderStatusLabel,
  updatePurchaseOrder,
} from './order.service.js';

const BASE = `${API_BASE_PATH}/purchase/orders`;

const EXPORT_COLUMNS: readonly XlsxColumn<PurchaseOrderHeaderRow>[] = [
  { header: 'Number', value: (row) => row.number ?? 'Draft' },
  { header: 'Date', value: (row) => row.documentDate },
  { header: 'Supplier code', value: (row) => row.supplierCode },
  { header: 'Supplier', value: (row) => row.supplierName },
  { header: 'Status', value: (row) => purchaseOrderStatusLabel(row.status) },
  { header: 'Expected date', value: (row) => row.expectedDate },
  { header: 'Payment term', value: (row) => row.paymentTermName },
  { header: 'GST', value: (row) => (row.taxMode === 'INTRA' ? 'CGST + SGST' : 'IGST') },
  { header: 'Taxable', value: (row) => row.taxableTotal, numeric: true },
  { header: 'CGST', value: (row) => row.cgstTotal, numeric: true },
  { header: 'SGST', value: (row) => row.sgstTotal, numeric: true },
  { header: 'IGST', value: (row) => row.igstTotal, numeric: true },
  { header: 'Total', value: (row) => row.grandTotal, numeric: true },
];

export const purchaseOrderRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'purchase.order.view' } },
      schema: {
        querystring: purchaseOrderListQuerySchema,
        response: { 200: purchaseOrderListResponseSchema },
      },
    },
    (request) => listPurchaseOrderPage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/export`,
    {
      config: { access: { permission: 'purchase.order.export' } },
      schema: { querystring: purchaseOrderListQuerySchema },
    },
    async (request, reply) => {
      const rows = await exportPurchaseOrders(serviceContext(request), request.query);
      const xlsx = await toXlsx(EXPORT_COLUMNS, rows, 'Purchase orders');
      return sendXlsx(reply, xlsxFileName('purchase-orders'), xlsx);
    },
  );

  routes.get(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'purchase.order.view' } },
      schema: { params: idParamsSchema, response: { 200: purchaseOrderSchema } },
    },
    (request) => getPurchaseOrder(serviceContext(request), request.params.id),
  );

  routes.get(
    `${BASE}/:id/pending`,
    {
      config: { access: { permission: 'purchase.order.view' } },
      schema: { params: idParamsSchema, response: { 200: purchaseOrderPendingSchema } },
    },
    (request) => getPurchaseOrderPending(serviceContext(request), request.params.id),
  );

  routes.post(
    BASE,
    {
      config: { access: { permission: 'purchase.order.create' } },
      schema: { body: purchaseOrderInputSchema, response: { 201: purchaseOrderSchema } },
    },
    async (request, reply) => {
      const created = await createPurchaseOrder(serviceContext(request), request.body);
      return reply.code(201).send(created);
    },
  );

  routes.patch(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'purchase.order.edit' } },
      schema: {
        params: idParamsSchema,
        body: purchaseOrderInputSchema,
        response: { 200: purchaseOrderSchema },
      },
    },
    (request) => updatePurchaseOrder(serviceContext(request), request.params.id, request.body),
  );

  routes.delete(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'purchase.order.edit' } },
      schema: { params: idParamsSchema },
    },
    async (request, reply) => {
      await deletePurchaseOrder(serviceContext(request), request.params.id);
      return reply.code(204).send();
    },
  );

  routes.post(
    `${BASE}/:id/post`,
    {
      config: { access: { permission: 'purchase.order.post' } },
      schema: { params: idParamsSchema, response: { 200: purchaseOrderSchema } },
    },
    (request) => postPurchaseOrder(serviceContext(request), request.params.id),
  );

  routes.post(
    `${BASE}/:id/cancel`,
    {
      config: { access: { permission: 'purchase.order.cancel' } },
      schema: { params: idParamsSchema, response: { 200: purchaseOrderSchema } },
    },
    (request) => cancelPurchaseOrder(serviceContext(request), request.params.id),
  );

  routes.get(
    `${BASE}/:id/pdf`,
    {
      config: { access: { permission: 'purchase.order.print' } },
      schema: { params: idParamsSchema },
    },
    async (request, reply) => {
      const pdf = await printPurchaseOrder(
        serviceContext(request),
        printFilesOf(request),
        app.pdf,
        request.params.id,
      );
      return sendPdf(reply, pdf.fileName, pdf.bytes);
    },
  );

  done();
};
