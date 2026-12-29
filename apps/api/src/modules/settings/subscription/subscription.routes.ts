/**
 * Settings → Subscription (contract `billing/subscription.ts`, `SUBSCRIPTION_SETTINGS_ROUTES`).
 * Read-only; the company is always the signed-in user's own. Paying online: checkout.routes.ts.
 *
 *   GET /api/settings/subscription                           summary + this organization's payments
 *   GET /api/settings/subscription/payments/:id/receipt.pdf  PDF receipt of one of its payments
 *
 * Both need `masters.company.view`: whoever may view the company settings may view the
 * subscription (Admin has every permission). Being GETs, they stay open while the subscription is
 * expired (read-only) so the organization can see what is due and print its receipts.
 *
 * The receipt is rendered by the master admin's renderer (`renderSubscriptionReceiptPdf`), given
 * the session's company (`scopeOf`), never a value from the request: another organization's
 * payment id answers 404, exactly like a missing one.
 */
import {
  API_BASE_PATH,
  idParamsSchema,
  SUBSCRIPTION_SETTINGS_ROUTES,
  subscriptionOverviewSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { sendPdf } from '../../../core/pdf/pdf.plugin.js';
import { scopeOf, serviceContext } from '../../../core/tenant/request-scope.js';
import { renderSubscriptionReceiptPdf } from '../../platform/payments/receipt/subscription-receipt.js';
import { getSubscriptionOverview } from './subscription.service.js';

export const subscriptionSettingsRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    `${API_BASE_PATH}${SUBSCRIPTION_SETTINGS_ROUTES.overview}`,
    {
      config: { access: { permission: 'masters.company.view' } },
      schema: { response: { 200: subscriptionOverviewSchema } },
    },
    (request) => getSubscriptionOverview(serviceContext(request)),
  );

  routes.get(
    `${API_BASE_PATH}${SUBSCRIPTION_SETTINGS_ROUTES.paymentReceipt}`,
    {
      config: { access: { permission: 'masters.company.view' } },
      schema: { params: idParamsSchema },
    },
    async (request, reply) => {
      const pdf = await renderSubscriptionReceiptPdf(app, {
        paymentId: request.params.id,
        companyId: scopeOf(request).companyId,
      });
      return sendPdf(reply, pdf.fileName, pdf.bytes);
    },
  );

  done();
};
