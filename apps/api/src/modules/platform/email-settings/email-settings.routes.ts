/**
 * Master admin email (SMTP) settings routes (contract: `@erp/shared`
 * platform/platform-email-settings.ts). Every route `config.access: 'platform'`.
 *
 *   GET  /api/platform/email-settings        the saved settings (never the password)
 *   PUT  /api/platform/email-settings        save (empty password = keep the saved one)
 *   POST /api/platform/email-settings/test   send a test email through the saved settings
 *
 * The test route has its own small rate limit: each call opens an SMTP connection and sends a
 * real email, so it must not become a way to flood an inbox or the provider's daily quota.
 */
import type { RateLimitOptions } from '@fastify/rate-limit';
import type { FastifyPluginCallback } from 'fastify';
import { API_BASE_PATH } from '@erp/shared';
import {
  PLATFORM_EMAIL_SETTINGS_ROUTES,
  platformEmailSettingsInputSchema,
  platformEmailSettingsSchema,
  platformEmailTestInputSchema,
  platformEmailTestResultSchema,
} from '@erp/shared';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { platformContext } from '../platform-common/platform-context.js';
import type { PlatformAdminRoutesOptions } from '../platform.routes.js';
import { getEmailSettings, saveEmailSettings, sendTestEmail } from './email-settings.service.js';

const url = (path: string) => `${API_BASE_PATH}${path}`;
const ACCESS = { access: 'platform' } as const;

/** Test emails per client per minute. */
export const EMAIL_TEST_RATE_LIMIT = {
  max: 5,
  timeWindow: 60_000,
} as const satisfies RateLimitOptions;

export const platformEmailSettingsRoutes: FastifyPluginCallback<PlatformAdminRoutesOptions> = (
  app,
  options,
  done,
) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const clock = options.now ?? (() => new Date());

  routes.get(
    url(PLATFORM_EMAIL_SETTINGS_ROUTES.settings),
    { config: ACCESS, schema: { response: { 200: platformEmailSettingsSchema } } },
    (request) => getEmailSettings(platformContext(request, clock), app.settingsSecrets),
  );

  routes.put(
    url(PLATFORM_EMAIL_SETTINGS_ROUTES.settings),
    {
      config: ACCESS,
      schema: {
        body: platformEmailSettingsInputSchema,
        response: { 200: platformEmailSettingsSchema },
      },
    },
    (request) =>
      saveEmailSettings(platformContext(request, clock), app.settingsSecrets, request.body),
  );

  routes.post(
    url(PLATFORM_EMAIL_SETTINGS_ROUTES.test),
    {
      config: { ...ACCESS, rateLimit: EMAIL_TEST_RATE_LIMIT },
      schema: {
        body: platformEmailTestInputSchema,
        response: { 200: platformEmailTestResultSchema },
      },
    },
    (request) => sendTestEmail(platformContext(request, clock), app.email, request.body.to),
  );

  done();
};
