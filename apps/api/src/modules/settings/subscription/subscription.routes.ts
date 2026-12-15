/**
 * Settings → Subscription (contract `billing/subscription.ts`, `SUBSCRIPTION_SETTINGS_ROUTES`).
 * Read-only; the company is always the signed-in user's own.
 *
 *   GET /api/settings/subscription   summary + this organization's payments   masters.company.view
 *
 * Whoever may view the company settings may view the subscription (Admin has every permission).
 * Being a GET, it stays open while the subscription is expired (read-only) so the organization
 * can see what is due.
 */
import {
  API_BASE_PATH,
  SUBSCRIPTION_SETTINGS_ROUTES,
  subscriptionOverviewSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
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

  done();
};
