/**
 * Master admin billing settings routes (contract: `@erp/shared`
 * platform/platform-billing-settings.ts): the seller printed on subscription GST invoices. Every
 * route `config.access: 'platform'`.
 *
 *   GET /api/platform/billing-settings   the saved seller details (null = none yet)
 *   PUT /api/platform/billing-settings   save them
 */
import {
  API_BASE_PATH,
  PLATFORM_BILLING_SETTINGS_ROUTE,
  platformBillingSettingsAnswerSchema,
  platformBillingSettingsInputSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { platformContext } from '../platform-common/platform-context.js';
import type { PlatformAdminRoutesOptions } from '../platform.routes.js';
import { getBillingSettings, saveBillingSettings } from './billing-settings.service.js';

const URL_PATH = `${API_BASE_PATH}${PLATFORM_BILLING_SETTINGS_ROUTE}`;
const ACCESS = { access: 'platform' } as const;

export const platformBillingSettingsRoutes: FastifyPluginCallback<PlatformAdminRoutesOptions> = (
  app,
  options,
  done,
) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const clock = options.now ?? (() => new Date());

  routes.get(
    URL_PATH,
    { config: ACCESS, schema: { response: { 200: platformBillingSettingsAnswerSchema } } },
    async (request) => ({
      settings: await getBillingSettings(platformContext(request, clock)),
      razorpayConfigured: app.razorpay !== null,
    }),
  );

  routes.put(
    URL_PATH,
    {
      config: ACCESS,
      schema: {
        body: platformBillingSettingsInputSchema,
        response: { 200: platformBillingSettingsAnswerSchema },
      },
    },
    async (request) => ({
      settings: await saveBillingSettings(platformContext(request, clock), request.body),
      razorpayConfigured: app.razorpay !== null,
    }),
  );

  done();
};
