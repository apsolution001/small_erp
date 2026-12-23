/**
 * Payment term master routes (contract `masters/warehouse-payment-term.ts`, permissions
 * `masters.paymentTerm.*`). Each route declares its access, validates with the shared Zod schemas
 * and calls the service. Nothing else lives here.
 *
 *   GET   /api/masters/payment-terms                 list (paged, search, sort, status)  .view
 *   GET   /api/masters/payment-terms/options         dropdown (active, include)          signed in*
 *   GET   /api/masters/payment-terms/export          Excel (.xlsx) of all pages of the filters     .export
 *   GET   /api/masters/payment-terms/:id             one term                            .view
 *   POST  /api/masters/payment-terms                 create                              .create
 *   PATCH /api/masters/payment-terms/:id             update                              .edit
 *   POST  /api/masters/payment-terms/:id/deactivate  deactivate                          .deactivate
 *   POST  /api/masters/payment-terms/:id/activate    activate                            .deactivate
 *
 * No `next-code`: payment terms have no code. Bulk import comes with the Excel import feature.
 */
import {
  API_BASE_PATH,
  idParamsSchema,
  optionsQuerySchema,
  optionsResponseSchema,
  paymentTermInputSchema,
  paymentTermListQuerySchema,
  paymentTermListResponseSchema,
  paymentTermSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { sendXlsx, toXlsx, xlsxFileName, type XlsxColumn } from '../../../core/export/xlsx.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import type { PaymentTermRow } from './payment-term.repo.js';
import {
  createPaymentTerm,
  exportPaymentTerms,
  getPaymentTerm,
  listPaymentTermOptions,
  listPaymentTermPage,
  setPaymentTermActive,
  updatePaymentTermRecord,
} from './payment-term.service.js';

const BASE = `${API_BASE_PATH}/masters/payment-terms`;

const EXPORT_COLUMNS: readonly XlsxColumn<PaymentTermRow>[] = [
  { header: 'Name', value: (row) => row.name },
  { header: 'Days', value: (row) => row.days, numeric: true },
  { header: 'Status', value: (row) => (row.isActive ? 'Active' : 'Inactive') },
];

export const paymentTermRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'masters.paymentTerm.view' } },
      schema: {
        querystring: paymentTermListQuerySchema,
        response: { 200: paymentTermListResponseSchema },
      },
    },
    (request) => listPaymentTermPage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/options`,
    {
      // Dropdown rule (owner, 2026-12-09): any signed-in user of the company may pick a term on
      // the screens they are allowed to use (Customer, Supplier) without the Payment terms screen
      // itself. It returns only id, name and active flag of the company's own records.
      config: { access: 'authenticated' },
      schema: { querystring: optionsQuerySchema, response: { 200: optionsResponseSchema } },
    },
    (request) => listPaymentTermOptions(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/export`,
    {
      config: { access: { permission: 'masters.paymentTerm.export' } },
      schema: { querystring: paymentTermListQuerySchema },
    },
    async (request, reply) => {
      const rows = await exportPaymentTerms(serviceContext(request), request.query);
      return sendXlsx(
        reply,
        xlsxFileName('payment-terms'),
        await toXlsx(EXPORT_COLUMNS, rows, 'Payment terms'),
      );
    },
  );

  routes.get(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'masters.paymentTerm.view' } },
      schema: { params: idParamsSchema, response: { 200: paymentTermSchema } },
    },
    (request) => getPaymentTerm(serviceContext(request), request.params.id),
  );

  routes.post(
    BASE,
    {
      config: { access: { permission: 'masters.paymentTerm.create' } },
      schema: { body: paymentTermInputSchema, response: { 201: paymentTermSchema } },
    },
    async (request, reply) => {
      const created = await createPaymentTerm(serviceContext(request), request.body);
      return reply.code(201).send(created);
    },
  );

  routes.patch(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'masters.paymentTerm.edit' } },
      schema: {
        params: idParamsSchema,
        body: paymentTermInputSchema,
        response: { 200: paymentTermSchema },
      },
    },
    (request) => updatePaymentTermRecord(serviceContext(request), request.params.id, request.body),
  );

  routes.post(
    `${BASE}/:id/deactivate`,
    {
      config: { access: { permission: 'masters.paymentTerm.deactivate' } },
      schema: { params: idParamsSchema, response: { 200: paymentTermSchema } },
    },
    (request) => setPaymentTermActive(serviceContext(request), request.params.id, false),
  );

  routes.post(
    `${BASE}/:id/activate`,
    {
      config: { access: { permission: 'masters.paymentTerm.deactivate' } },
      schema: { params: idParamsSchema, response: { 200: paymentTermSchema } },
    },
    (request) => setPaymentTermActive(serviceContext(request), request.params.id, true),
  );

  done();
};
