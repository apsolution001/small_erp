/**
 * Receipt routes (contract `accounts/receipt.ts`, permissions `accounts.receipt.*`). Each route
 * declares its access, validates with the shared Zod schemas and calls the service.
 *
 *   GET    /api/accounts/receipts                list (paged, filters, search, sort)     .view
 *   GET    /api/accounts/receipts/export         Excel of all pages of the filters      .export
 *   GET    /api/accounts/receipts/open-items     a customer's invoices + opening to settle .view
 *   GET    /api/accounts/receipts/:id            one receipt with its allocations        .view
 *   POST   /api/accounts/receipts                create a DRAFT                          .create
 *   PATCH  /api/accounts/receipts/:id            edit a DRAFT (full input)               .edit
 *   DELETE /api/accounts/receipts/:id            delete a DRAFT (204)                    .edit
 *   POST   /api/accounts/receipts/:id/post       post: RCP number, invoices' paid amounts .post
 *   POST   /api/accounts/receipts/:id/cancel     cancel a posted receipt                 .cancel
 *
 * Deleting a draft is part of draft editing, so it needs `.edit` (as for every document).
 */
import {
  API_BASE_PATH,
  DOCUMENT_STATUSES,
  idParamsSchema,
  PAYMENT_MODES,
  receiptInputSchema,
  receiptListQuerySchema,
  receiptListResponseSchema,
  receiptSchema,
  receivableOpenItemsQuerySchema,
  receivableOpenItemsSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { sendXlsx, toXlsx, xlsxFileName, type XlsxColumn } from '../../../core/export/xlsx.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import type { ReceiptRow } from './receipt.repo.js';
import {
  cancelReceipt,
  createReceipt,
  deleteReceiptDraft,
  exportReceipts,
  getReceipt,
  listReceiptPage,
  postReceipt,
  receivableOpenItems,
  updateReceiptDraft,
} from './receipt.service.js';

const BASE = `${API_BASE_PATH}/accounts/receipts`;

const EXPORT_COLUMNS: readonly XlsxColumn<ReceiptRow>[] = [
  { header: 'Number', value: (row) => row.number },
  { header: 'Date', value: (row) => row.documentDate },
  { header: 'Status', value: (row) => DOCUMENT_STATUSES[row.status] },
  { header: 'Customer code', value: (row) => row.customerCode },
  { header: 'Customer', value: (row) => row.customerName },
  { header: 'Mode', value: (row) => PAYMENT_MODES[row.mode] },
  { header: 'Reference no', value: (row) => row.referenceNo },
  { header: 'Reference date', value: (row) => row.referenceDate },
  { header: 'Amount', value: (row) => row.amount, numeric: true },
  { header: 'TDS', value: (row) => row.tdsAmount, numeric: true },
  { header: 'Allocated', value: (row) => row.allocatedTotal, numeric: true },
  { header: 'On account', value: (row) => row.onAccountAmount, numeric: true },
  { header: 'Notes', value: (row) => row.notes },
];

export const receiptRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'accounts.receipt.view' } },
      schema: {
        querystring: receiptListQuerySchema,
        response: { 200: receiptListResponseSchema },
      },
    },
    (request) => listReceiptPage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/export`,
    {
      config: { access: { permission: 'accounts.receipt.export' } },
      schema: { querystring: receiptListQuerySchema },
    },
    async (request, reply) => {
      const rows = await exportReceipts(serviceContext(request), request.query);
      const xlsx = await toXlsx(EXPORT_COLUMNS, rows, 'Receipts');
      return sendXlsx(reply, xlsxFileName('receipts'), xlsx);
    },
  );

  routes.get(
    `${BASE}/open-items`,
    {
      config: { access: { permission: 'accounts.receipt.view' } },
      schema: {
        querystring: receivableOpenItemsQuerySchema,
        response: { 200: receivableOpenItemsSchema },
      },
    },
    (request) => receivableOpenItems(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'accounts.receipt.view' } },
      schema: { params: idParamsSchema, response: { 200: receiptSchema } },
    },
    (request) => getReceipt(serviceContext(request), request.params.id),
  );

  routes.post(
    BASE,
    {
      config: { access: { permission: 'accounts.receipt.create' } },
      schema: { body: receiptInputSchema, response: { 201: receiptSchema } },
    },
    async (request, reply) => {
      const created = await createReceipt(serviceContext(request), request.body);
      return reply.code(201).send(created);
    },
  );

  routes.patch(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'accounts.receipt.edit' } },
      schema: {
        params: idParamsSchema,
        body: receiptInputSchema,
        response: { 200: receiptSchema },
      },
    },
    (request) => updateReceiptDraft(serviceContext(request), request.params.id, request.body),
  );

  routes.delete(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'accounts.receipt.edit' } },
      schema: { params: idParamsSchema },
    },
    async (request, reply) => {
      await deleteReceiptDraft(serviceContext(request), request.params.id);
      return reply.code(204).send();
    },
  );

  routes.post(
    `${BASE}/:id/post`,
    {
      config: { access: { permission: 'accounts.receipt.post' } },
      schema: { params: idParamsSchema, response: { 200: receiptSchema } },
    },
    (request) => postReceipt(serviceContext(request), request.params.id),
  );

  routes.post(
    `${BASE}/:id/cancel`,
    {
      config: { access: { permission: 'accounts.receipt.cancel' } },
      schema: { params: idParamsSchema, response: { 200: receiptSchema } },
    },
    (request) => cancelReceipt(serviceContext(request), request.params.id),
  );

  done();
};
