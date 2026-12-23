/**
 * Purchase Bill routes (contract `purchase/purchase.ts`, permissions `purchase.bill.*`). Each route
 * declares its access, validates with the shared Zod schemas and calls the service.
 *
 *   GET    /api/purchase/bills              list (paged, filters, search, sort)  purchase.bill.view
 *   GET    /api/purchase/bills/export       Excel of all pages of the filters   purchase.bill.export
 *   GET    /api/purchase/bills/:id          one bill with its lines              purchase.bill.view
 *   POST   /api/purchase/bills              create a DRAFT                       purchase.bill.create
 *   PATCH  /api/purchase/bills/:id          edit a DRAFT (full input)            purchase.bill.edit
 *   DELETE /api/purchase/bills/:id          delete a DRAFT (204)                 purchase.bill.edit
 *   POST   /api/purchase/bills/:id/post     post: PBL number                     purchase.bill.post
 *   POST   /api/purchase/bills/:id/cancel   cancel a posted bill                 purchase.bill.cancel
 *
 * Deleting a draft is part of draft editing ("draft (create/edit)" in the permission registry), so
 * it needs `purchase.bill.edit`.
 */
import {
  API_BASE_PATH,
  BILL_PAYMENT_STATUSES,
  billPaymentStatus,
  idParamsSchema,
  paiseToMoney,
  purchaseBillInputSchema,
  purchaseBillListQuerySchema,
  purchaseBillListResponseSchema,
  purchaseBillSchema,
  toPaise,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { sendXlsx, toXlsx, xlsxFileName, type XlsxColumn } from '../../../core/export/xlsx.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import {
  cancelBill,
  createBill,
  deleteBillDraft,
  exportBills,
  getBill,
  listBillPage,
  postBill,
  updateBillDraft,
  type BillExportRow,
} from './bill.service.js';

const BASE = `${API_BASE_PATH}/purchase/bills`;

const STATUS_LABEL = { DRAFT: 'Draft', POSTED: 'Posted', CANCELLED: 'Cancelled' } as const;

const EXPORT_COLUMNS: readonly XlsxColumn<BillExportRow>[] = [
  { header: 'Number', value: (row) => row.number },
  { header: 'Date', value: (row) => row.documentDate },
  { header: 'Status', value: (row) => STATUS_LABEL[row.status] },
  { header: 'Supplier code', value: (row) => row.supplierCode },
  { header: 'Supplier', value: (row) => row.supplierName },
  { header: 'Supplier bill no', value: (row) => row.supplierBillNo },
  { header: 'Supplier bill date', value: (row) => row.supplierBillDate },
  { header: 'Due date', value: (row) => row.dueDate },
  { header: 'Payment term', value: (row) => row.paymentTermName },
  { header: 'Purchase order', value: (row) => row.purchaseOrderNumber },
  { header: 'Goods receipts', value: (row) => row.goodsReceipts.map((g) => g.number).join(' ') },
  { header: 'Tax', value: (row) => (row.taxMode === 'INTRA' ? 'CGST + SGST' : 'IGST') },
  { header: 'Taxable', value: (row) => row.taxableTotal, numeric: true },
  { header: 'CGST', value: (row) => row.cgstTotal, numeric: true },
  { header: 'SGST', value: (row) => row.sgstTotal, numeric: true },
  { header: 'IGST', value: (row) => row.igstTotal, numeric: true },
  { header: 'Total', value: (row) => row.grandTotal, numeric: true },
  { header: 'Paid', value: (row) => row.paidAmount, numeric: true },
  {
    header: 'Balance',
    value: (row) => paiseToMoney(toPaise(row.grandTotal) - toPaise(row.paidAmount)),
    numeric: true,
  },
  {
    header: 'Payment',
    value: (row) => BILL_PAYMENT_STATUSES[billPaymentStatus(row.grandTotal, row.paidAmount)],
  },
];

export const purchaseBillRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'purchase.bill.view' } },
      schema: {
        querystring: purchaseBillListQuerySchema,
        response: { 200: purchaseBillListResponseSchema },
      },
    },
    (request) => listBillPage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/export`,
    {
      config: { access: { permission: 'purchase.bill.export' } },
      schema: { querystring: purchaseBillListQuerySchema },
    },
    async (request, reply) => {
      const rows = await exportBills(serviceContext(request), request.query);
      const xlsx = await toXlsx(EXPORT_COLUMNS, rows, 'Purchase bills');
      return sendXlsx(reply, xlsxFileName('purchase-bills'), xlsx);
    },
  );

  routes.get(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'purchase.bill.view' } },
      schema: { params: idParamsSchema, response: { 200: purchaseBillSchema } },
    },
    (request) => getBill(serviceContext(request), request.params.id),
  );

  routes.post(
    BASE,
    {
      config: { access: { permission: 'purchase.bill.create' } },
      schema: { body: purchaseBillInputSchema, response: { 201: purchaseBillSchema } },
    },
    async (request, reply) => {
      const created = await createBill(serviceContext(request), request.body);
      return reply.code(201).send(created);
    },
  );

  routes.patch(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'purchase.bill.edit' } },
      schema: {
        params: idParamsSchema,
        body: purchaseBillInputSchema,
        response: { 200: purchaseBillSchema },
      },
    },
    (request) => updateBillDraft(serviceContext(request), request.params.id, request.body),
  );

  routes.delete(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'purchase.bill.edit' } },
      schema: { params: idParamsSchema },
    },
    async (request, reply) => {
      await deleteBillDraft(serviceContext(request), request.params.id);
      return reply.code(204).send();
    },
  );

  routes.post(
    `${BASE}/:id/post`,
    {
      config: { access: { permission: 'purchase.bill.post' } },
      schema: { params: idParamsSchema, response: { 200: purchaseBillSchema } },
    },
    (request) => postBill(serviceContext(request), request.params.id),
  );

  routes.post(
    `${BASE}/:id/cancel`,
    {
      config: { access: { permission: 'purchase.bill.cancel' } },
      schema: { params: idParamsSchema, response: { 200: purchaseBillSchema } },
    },
    (request) => cancelBill(serviceContext(request), request.params.id),
  );

  done();
};
