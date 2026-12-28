/**
 * Goods receipt (GRN) routes (contract `purchase/purchase.ts`, permissions `purchase.receipt.*`).
 * Each route declares its access, validates with the shared Zod schemas and calls the service.
 *
 *   GET    /api/purchase/receipts                 list (paged, search, filters)  purchase.receipt.view
 *   GET    /api/purchase/receipts/export          Excel of the filters           purchase.receipt.export
 *   GET    /api/purchase/receipts/:id             one GRN with its lines         purchase.receipt.view
 *   GET    /api/purchase/receipts/:id/returnable  lines left to return           purchase.receipt.view
 *   POST   /api/purchase/receipts                 create a DRAFT                 purchase.receipt.create
 *   PATCH  /api/purchase/receipts/:id             update a DRAFT (full input)    purchase.receipt.edit
 *   DELETE /api/purchase/receipts/:id             delete a DRAFT                 purchase.receipt.edit
 *   POST   /api/purchase/receipts/:id/post        number + stock IN + PO qty     purchase.receipt.post
 *   POST   /api/purchase/receipts/:id/cancel      stock reversed + PO qty back   purchase.receipt.cancel
 *
 * `returnable=true` keeps only POSTED receipts with something left to return that is still in
 * stock in the receipt's warehouse (list and export).
 */
import {
  API_BASE_PATH,
  goodsReceiptInputSchema,
  goodsReceiptListQuerySchema,
  goodsReceiptListResponseSchema,
  goodsReceiptReturnableSchema,
  goodsReceiptSchema,
  idParamsSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { sendXlsx, toXlsx, xlsxFileName, type XlsxColumn } from '../../../core/export/xlsx.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import type { GoodsReceiptHeaderRow } from './receipt.repo.js';
import {
  cancelGoodsReceipt,
  createGoodsReceipt,
  deleteGoodsReceipt,
  exportGoodsReceipts,
  getGoodsReceipt,
  getGoodsReceiptReturnable,
  goodsReceiptStatusLabel,
  listGoodsReceiptPage,
  postGoodsReceipt,
  updateGoodsReceipt,
} from './receipt.service.js';

const BASE = `${API_BASE_PATH}/purchase/receipts`;

const EXPORT_COLUMNS: readonly XlsxColumn<GoodsReceiptHeaderRow>[] = [
  { header: 'Number', value: (row) => row.number ?? 'Draft' },
  { header: 'Date', value: (row) => row.documentDate },
  { header: 'Supplier code', value: (row) => row.supplierCode },
  { header: 'Supplier', value: (row) => row.supplierName },
  { header: 'Purchase order', value: (row) => row.purchaseOrderNumber },
  { header: 'Warehouse', value: (row) => row.warehouseName },
  { header: 'Supplier document no.', value: (row) => row.supplierDocNo },
  { header: 'Status', value: (row) => goodsReceiptStatusLabel(row.status) },
];

export const goodsReceiptRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'purchase.receipt.view' } },
      schema: {
        querystring: goodsReceiptListQuerySchema,
        response: { 200: goodsReceiptListResponseSchema },
      },
    },
    (request) => listGoodsReceiptPage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/export`,
    {
      config: { access: { permission: 'purchase.receipt.export' } },
      schema: { querystring: goodsReceiptListQuerySchema },
    },
    async (request, reply) => {
      const rows = await exportGoodsReceipts(serviceContext(request), request.query);
      const xlsx = await toXlsx(EXPORT_COLUMNS, rows, 'Goods receipts');
      return sendXlsx(reply, xlsxFileName('goods-receipts'), xlsx);
    },
  );

  routes.get(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'purchase.receipt.view' } },
      schema: { params: idParamsSchema, response: { 200: goodsReceiptSchema } },
    },
    (request) => getGoodsReceipt(serviceContext(request), request.params.id),
  );

  routes.get(
    `${BASE}/:id/returnable`,
    {
      config: { access: { permission: 'purchase.receipt.view' } },
      schema: { params: idParamsSchema, response: { 200: goodsReceiptReturnableSchema } },
    },
    (request) => getGoodsReceiptReturnable(serviceContext(request), request.params.id),
  );

  routes.post(
    BASE,
    {
      config: { access: { permission: 'purchase.receipt.create' } },
      schema: { body: goodsReceiptInputSchema, response: { 201: goodsReceiptSchema } },
    },
    async (request, reply) => {
      const created = await createGoodsReceipt(serviceContext(request), request.body);
      return reply.code(201).send(created);
    },
  );

  routes.patch(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'purchase.receipt.edit' } },
      schema: {
        params: idParamsSchema,
        body: goodsReceiptInputSchema,
        response: { 200: goodsReceiptSchema },
      },
    },
    (request) => updateGoodsReceipt(serviceContext(request), request.params.id, request.body),
  );

  routes.delete(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'purchase.receipt.edit' } },
      schema: { params: idParamsSchema },
    },
    async (request, reply) => {
      await deleteGoodsReceipt(serviceContext(request), request.params.id);
      return reply.code(204).send();
    },
  );

  routes.post(
    `${BASE}/:id/post`,
    {
      config: { access: { permission: 'purchase.receipt.post' } },
      schema: { params: idParamsSchema, response: { 200: goodsReceiptSchema } },
    },
    (request) => postGoodsReceipt(serviceContext(request), request.params.id),
  );

  routes.post(
    `${BASE}/:id/cancel`,
    {
      config: { access: { permission: 'purchase.receipt.cancel' } },
      schema: { params: idParamsSchema, response: { 200: goodsReceiptSchema } },
    },
    (request) => cancelGoodsReceipt(serviceContext(request), request.params.id),
  );

  done();
};
