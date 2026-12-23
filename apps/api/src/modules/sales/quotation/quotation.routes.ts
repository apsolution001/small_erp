/**
 * Quotation routes (contract `sales/quotation.ts`, permissions `sales.quotation.*`). Each route
 * declares its access, validates with the shared Zod schemas and calls the service.
 *
 *   GET    /api/sales/quotations              list (paged, search, filters, sort)  sales.quotation.view
 *   GET    /api/sales/quotations/export       Excel of all pages of the filters    sales.quotation.export
 *   GET    /api/sales/quotations/:id          one quotation with its lines         sales.quotation.view
 *   POST   /api/sales/quotations              create a DRAFT (posted at once*)      sales.quotation.create
 *   PATCH  /api/sales/quotations/:id          update a DRAFT (full input)*         sales.quotation.edit
 *   DELETE /api/sales/quotations/:id          delete a DRAFT                       sales.quotation.edit
 *   POST   /api/sales/quotations/:id/post     DRAFT → SENT, number assigned        sales.quotation.post
 *   POST   /api/sales/quotations/:id/cancel   SENT → CANCELLED                     sales.quotation.cancel
 *
 * (*) When the company does not require posting quotations, POST and PATCH answer a SENT quotation
 * and PATCH also takes a SENT one that is still `editable`. Only create / edit is needed for that.
 *
 * Deleting a draft uses `edit`: the permission registry has no `delete` action for documents, and
 * a draft is the creator's work in progress.
 */
import {
  API_BASE_PATH,
  idParamsSchema,
  quotationInputSchema,
  quotationListQuerySchema,
  quotationListResponseSchema,
  quotationSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { sendXlsx, toXlsx, xlsxFileName, type XlsxColumn } from '../../../core/export/xlsx.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import type { QuotationHeaderRow } from './quotation.repo.js';
import {
  cancelQuotation,
  createQuotation,
  deleteQuotation,
  exportQuotations,
  getQuotation,
  listQuotationPage,
  postQuotation,
  quotationStatusLabel,
  updateQuotation,
} from './quotation.service.js';

const BASE = `${API_BASE_PATH}/sales/quotations`;

const EXPORT_COLUMNS: readonly XlsxColumn<QuotationHeaderRow>[] = [
  { header: 'Number', value: (row) => row.number ?? 'Draft' },
  { header: 'Date', value: (row) => row.documentDate },
  { header: 'Customer code', value: (row) => row.customerCode },
  { header: 'Customer', value: (row) => row.customerName },
  { header: 'Status', value: (row) => quotationStatusLabel(row.status) },
  { header: 'Valid until', value: (row) => row.validUntil },
  { header: 'Payment term', value: (row) => row.paymentTermName },
  { header: 'Lead', value: (row) => row.leadTitle ?? row.leadPersonName },
  { header: 'GST', value: (row) => (row.taxMode === 'INTRA' ? 'CGST + SGST' : 'IGST') },
  { header: 'Taxable', value: (row) => row.taxableTotal, numeric: true },
  { header: 'CGST', value: (row) => row.cgstTotal, numeric: true },
  { header: 'SGST', value: (row) => row.sgstTotal, numeric: true },
  { header: 'IGST', value: (row) => row.igstTotal, numeric: true },
  { header: 'Total', value: (row) => row.grandTotal, numeric: true },
];

export const quotationRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'sales.quotation.view' } },
      schema: {
        querystring: quotationListQuerySchema,
        response: { 200: quotationListResponseSchema },
      },
    },
    (request) => listQuotationPage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/export`,
    {
      config: { access: { permission: 'sales.quotation.export' } },
      schema: { querystring: quotationListQuerySchema },
    },
    async (request, reply) => {
      const rows = await exportQuotations(serviceContext(request), request.query);
      const xlsx = await toXlsx(EXPORT_COLUMNS, rows, 'Quotations');
      return sendXlsx(reply, xlsxFileName('quotations'), xlsx);
    },
  );

  routes.get(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'sales.quotation.view' } },
      schema: { params: idParamsSchema, response: { 200: quotationSchema } },
    },
    (request) => getQuotation(serviceContext(request), request.params.id),
  );

  routes.post(
    BASE,
    {
      config: { access: { permission: 'sales.quotation.create' } },
      schema: { body: quotationInputSchema, response: { 201: quotationSchema } },
    },
    async (request, reply) => {
      const created = await createQuotation(serviceContext(request), request.body);
      return reply.code(201).send(created);
    },
  );

  routes.patch(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'sales.quotation.edit' } },
      schema: {
        params: idParamsSchema,
        body: quotationInputSchema,
        response: { 200: quotationSchema },
      },
    },
    (request) => updateQuotation(serviceContext(request), request.params.id, request.body),
  );

  routes.delete(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'sales.quotation.edit' } },
      schema: { params: idParamsSchema },
    },
    async (request, reply) => {
      await deleteQuotation(serviceContext(request), request.params.id);
      return reply.code(204).send();
    },
  );

  routes.post(
    `${BASE}/:id/post`,
    {
      config: { access: { permission: 'sales.quotation.post' } },
      schema: { params: idParamsSchema, response: { 200: quotationSchema } },
    },
    (request) => postQuotation(serviceContext(request), request.params.id),
  );

  routes.post(
    `${BASE}/:id/cancel`,
    {
      config: { access: { permission: 'sales.quotation.cancel' } },
      schema: { params: idParamsSchema, response: { 200: quotationSchema } },
    },
    (request) => cancelQuotation(serviceContext(request), request.params.id),
  );

  done();
};
