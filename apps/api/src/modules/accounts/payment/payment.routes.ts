/**
 * Payment routes (contract `accounts/payment.ts`, permissions `accounts.payment.*`). Each route
 * declares its access, validates with the shared Zod schemas and calls the service.
 *
 *   GET    /api/accounts/payments                list (paged, filters, search, sort)   .view
 *   GET    /api/accounts/payments/export         Excel of all pages of the filters    .export
 *   GET    /api/accounts/payments/open-items     a supplier's bills + opening to settle .view
 *   GET    /api/accounts/payments/:id            one payment with its allocations      .view
 *   POST   /api/accounts/payments                create a DRAFT                        .create
 *   PATCH  /api/accounts/payments/:id            edit a DRAFT (full input)             .edit
 *   DELETE /api/accounts/payments/:id            delete a DRAFT (204)                  .edit
 *   POST   /api/accounts/payments/:id/post       post: PAY number, bills' paid amounts .post
 *   POST   /api/accounts/payments/:id/cancel     cancel a posted payment               .cancel
 *
 * Deleting a draft is part of draft editing, so it needs `.edit` (as for every document).
 */
import {
  API_BASE_PATH,
  DOCUMENT_STATUSES,
  idParamsSchema,
  PAYMENT_MODES,
  payableOpenItemsQuerySchema,
  payableOpenItemsSchema,
  paymentInputSchema,
  paymentListQuerySchema,
  paymentListResponseSchema,
  paymentSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { sendXlsx, toXlsx, xlsxFileName, type XlsxColumn } from '../../../core/export/xlsx.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import type { PaymentRow } from './payment.repo.js';
import {
  cancelPayment,
  createPayment,
  deletePaymentDraft,
  exportPayments,
  getPayment,
  listPaymentPage,
  payableOpenItems,
  postPayment,
  updatePaymentDraft,
} from './payment.service.js';

const BASE = `${API_BASE_PATH}/accounts/payments`;

const EXPORT_COLUMNS: readonly XlsxColumn<PaymentRow>[] = [
  { header: 'Number', value: (row) => row.number },
  { header: 'Date', value: (row) => row.documentDate },
  { header: 'Status', value: (row) => DOCUMENT_STATUSES[row.status] },
  { header: 'Supplier code', value: (row) => row.supplierCode },
  { header: 'Supplier', value: (row) => row.supplierName },
  { header: 'Mode', value: (row) => PAYMENT_MODES[row.mode] },
  { header: 'Reference no', value: (row) => row.referenceNo },
  { header: 'Reference date', value: (row) => row.referenceDate },
  { header: 'Amount', value: (row) => row.amount, numeric: true },
  { header: 'TDS', value: (row) => row.tdsAmount, numeric: true },
  { header: 'Allocated', value: (row) => row.allocatedTotal, numeric: true },
  { header: 'On account', value: (row) => row.onAccountAmount, numeric: true },
  { header: 'Notes', value: (row) => row.notes },
];

export const paymentRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'accounts.payment.view' } },
      schema: {
        querystring: paymentListQuerySchema,
        response: { 200: paymentListResponseSchema },
      },
    },
    (request) => listPaymentPage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/export`,
    {
      config: { access: { permission: 'accounts.payment.export' } },
      schema: { querystring: paymentListQuerySchema },
    },
    async (request, reply) => {
      const rows = await exportPayments(serviceContext(request), request.query);
      const xlsx = await toXlsx(EXPORT_COLUMNS, rows, 'Payments');
      return sendXlsx(reply, xlsxFileName('payments'), xlsx);
    },
  );

  routes.get(
    `${BASE}/open-items`,
    {
      config: { access: { permission: 'accounts.payment.view' } },
      schema: {
        querystring: payableOpenItemsQuerySchema,
        response: { 200: payableOpenItemsSchema },
      },
    },
    (request) => payableOpenItems(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'accounts.payment.view' } },
      schema: { params: idParamsSchema, response: { 200: paymentSchema } },
    },
    (request) => getPayment(serviceContext(request), request.params.id),
  );

  routes.post(
    BASE,
    {
      config: { access: { permission: 'accounts.payment.create' } },
      schema: { body: paymentInputSchema, response: { 201: paymentSchema } },
    },
    async (request, reply) => {
      const created = await createPayment(serviceContext(request), request.body);
      return reply.code(201).send(created);
    },
  );

  routes.patch(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'accounts.payment.edit' } },
      schema: {
        params: idParamsSchema,
        body: paymentInputSchema,
        response: { 200: paymentSchema },
      },
    },
    (request) => updatePaymentDraft(serviceContext(request), request.params.id, request.body),
  );

  routes.delete(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'accounts.payment.edit' } },
      schema: { params: idParamsSchema },
    },
    async (request, reply) => {
      await deletePaymentDraft(serviceContext(request), request.params.id);
      return reply.code(204).send();
    },
  );

  routes.post(
    `${BASE}/:id/post`,
    {
      config: { access: { permission: 'accounts.payment.post' } },
      schema: { params: idParamsSchema, response: { 200: paymentSchema } },
    },
    (request) => postPayment(serviceContext(request), request.params.id),
  );

  routes.post(
    `${BASE}/:id/cancel`,
    {
      config: { access: { permission: 'accounts.payment.cancel' } },
      schema: { params: idParamsSchema, response: { 200: paymentSchema } },
    },
    (request) => cancelPayment(serviceContext(request), request.params.id),
  );

  done();
};
