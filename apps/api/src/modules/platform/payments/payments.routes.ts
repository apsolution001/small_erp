/**
 * Master admin payment routes (contract: `@erp/shared` platform/platform-payments.ts). Every route
 * `config.access: 'platform'`; the organization is always the one in the path.
 *
 *   GET  /api/platform/payments                                 list, all organizations
 *   GET  /api/platform/payments/:paymentId/receipt.pdf          tax invoice PDF
 *   GET  /api/platform/organizations/:id/payments               list, one organization
 *   GET  /api/platform/organizations/:id/payments/quote         quote (writes nothing)
 *   POST /api/platform/organizations/:id/payments               record a payment
 *   POST /api/platform/organizations/:id/payments/:paymentId/cancel   cancel (reason required)
 */
import {
  API_BASE_PATH,
  organizationParamsSchema,
  organizationPaymentParamsSchema,
  PLATFORM_ORGANIZATION_ROUTES,
  PLATFORM_PAYMENT_ROUTES,
  platformPaymentListQuerySchema,
  platformPaymentListResponseSchema,
  platformPaymentParamsSchema,
  platformPaymentQuoteQuerySchema,
  platformPaymentQuoteSchema,
  subscriptionPaymentCancelSchema,
  subscriptionPaymentInputSchema,
  subscriptionPaymentSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { AppError } from '../../../core/http/app-error.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { sendPdf } from '../../../core/pdf/pdf.plugin.js';
import { requirePlatformUser } from '../../../core/platform/platform-guard.js';
import { platformContext } from '../platform-common/platform-context.js';
import type { PlatformAdminRoutesOptions } from '../platform.routes.js';
import { renderSubscriptionReceiptPdf } from './receipt/subscription-receipt.js';
import { assertOrganizationExists } from '../platform-common/billing-snapshot.js';
import { findPaymentCompanyId, listPayments } from './payments.repo.js';
import {
  cancelPayment,
  PAYMENT_NOT_FOUND,
  quotePayment,
  recordPayment,
} from './payments.service.js';

const url = (path: string) => `${API_BASE_PATH}${path}`;
const ACCESS = { access: 'platform' } as const;

export const platformPaymentRoutes: FastifyPluginCallback<PlatformAdminRoutesOptions> = (
  app,
  options,
  done,
) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const clock = options.now ?? (() => new Date());

  routes.get(
    url(PLATFORM_PAYMENT_ROUTES.list),
    {
      config: ACCESS,
      schema: {
        querystring: platformPaymentListQuerySchema,
        response: { 200: platformPaymentListResponseSchema },
      },
    },
    async (request) => {
      const ctx = platformContext(request, clock);
      const page = await listPayments(ctx.db, request.query, null);
      return { ...page, page: request.query.page, pageSize: request.query.pageSize };
    },
  );

  routes.get(
    url(PLATFORM_PAYMENT_ROUTES.receipt),
    { config: ACCESS, schema: { params: platformPaymentParamsSchema } },
    async (request, reply) => {
      requirePlatformUser(request);
      const { paymentId } = request.params;
      const companyId = await findPaymentCompanyId(app.db, paymentId);
      if (companyId === undefined) throw new AppError('not_found', PAYMENT_NOT_FOUND);
      const pdf = await renderSubscriptionReceiptPdf(app, { paymentId, companyId });
      return sendPdf(reply, pdf.fileName, pdf.bytes);
    },
  );

  routes.get(
    url(PLATFORM_ORGANIZATION_ROUTES.payments),
    {
      config: ACCESS,
      schema: {
        params: organizationParamsSchema,
        querystring: platformPaymentListQuerySchema,
        response: { 200: platformPaymentListResponseSchema },
      },
    },
    async (request) => {
      const ctx = platformContext(request, clock);
      await assertOrganizationExists(ctx.db, request.params.id);
      const page = await listPayments(ctx.db, request.query, request.params.id);
      return { ...page, page: request.query.page, pageSize: request.query.pageSize };
    },
  );

  routes.get(
    url(PLATFORM_ORGANIZATION_ROUTES.paymentQuote),
    {
      config: ACCESS,
      schema: {
        params: organizationParamsSchema,
        querystring: platformPaymentQuoteQuerySchema,
        response: { 200: platformPaymentQuoteSchema },
      },
    },
    (request) => quotePayment(platformContext(request, clock), request.params.id, request.query),
  );

  routes.post(
    url(PLATFORM_ORGANIZATION_ROUTES.payments),
    {
      config: ACCESS,
      schema: {
        params: organizationParamsSchema,
        body: subscriptionPaymentInputSchema,
        response: { 201: subscriptionPaymentSchema },
      },
    },
    async (request, reply) => {
      const payment = await recordPayment(
        platformContext(request, clock),
        request.params.id,
        request.body,
      );
      return reply.code(201).send(payment);
    },
  );

  routes.post(
    url(PLATFORM_ORGANIZATION_ROUTES.cancelPayment),
    {
      config: ACCESS,
      schema: {
        params: organizationPaymentParamsSchema,
        body: subscriptionPaymentCancelSchema,
        response: { 200: subscriptionPaymentSchema },
      },
    },
    (request) =>
      cancelPayment(
        platformContext(request, clock),
        request.params.id,
        request.params.paymentId,
        request.body.reason,
      ),
  );

  done();
};
