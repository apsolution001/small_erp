/**
 * Invoice email routes (contract `sales/invoice-email.ts`).
 *
 *   GET  /api/sales/invoices/:id/email   the address to start with       sales.invoice.print
 *   POST /api/sales/invoices/:id/email   queue the email (201)           sales.invoice.print
 *   GET  /api/sales/invoice-emails       the log (paged, filters, search) sales.invoice.view
 *
 * Sending uses `print`: who may download the PDF can already pass it on. Sending has its own rate
 * limit, because every organization's emails leave from the one Cipherverse mailbox.
 */
import {
  API_BASE_PATH,
  idParamsSchema,
  invoiceEmailDefaultsSchema,
  invoiceEmailInputSchema,
  invoiceEmailListQuerySchema,
  invoiceEmailListResponseSchema,
  invoiceEmailSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import {
  getInvoiceEmailDefaults,
  listInvoiceEmailPage,
  sendInvoiceEmail,
} from './invoice-email.service.js';

const INVOICE_EMAIL = `${API_BASE_PATH}/sales/invoices/:id/email`;

/** Per client IP. */
export const SEND_RATE_LIMIT = { max: 30, timeWindow: 60_000 } as const;

export const invoiceEmailRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    INVOICE_EMAIL,
    {
      config: { access: { permission: 'sales.invoice.print' } },
      schema: { params: idParamsSchema, response: { 200: invoiceEmailDefaultsSchema } },
    },
    (request) => getInvoiceEmailDefaults(serviceContext(request), request.params.id),
  );

  routes.post(
    INVOICE_EMAIL,
    {
      config: { access: { permission: 'sales.invoice.print' }, rateLimit: SEND_RATE_LIMIT },
      schema: {
        params: idParamsSchema,
        body: invoiceEmailInputSchema,
        response: { 201: invoiceEmailSchema },
      },
    },
    async (request, reply) => {
      const queued = await sendInvoiceEmail(
        serviceContext(request),
        request.params.id,
        request.body.toEmail,
      );
      return reply.code(201).send(queued);
    },
  );

  routes.get(
    `${API_BASE_PATH}/sales/invoice-emails`,
    {
      config: { access: { permission: 'sales.invoice.view' } },
      schema: {
        querystring: invoiceEmailListQuerySchema,
        response: { 200: invoiceEmailListResponseSchema },
      },
    },
    (request) => listInvoiceEmailPage(serviceContext(request), request.query),
  );

  done();
};
