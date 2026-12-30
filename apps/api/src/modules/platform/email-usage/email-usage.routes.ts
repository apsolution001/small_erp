/**
 * Emails sent for an organization (contract `platform/platform-email-usage.ts`), counts only.
 *
 *   GET /api/platform/organizations/:id/email-usage?month=2026-12   'platform'
 */
import {
  API_BASE_PATH,
  EMAIL_USAGE_ROUTE,
  emailUsageQuerySchema,
  emailUsageSchema,
  organizationParamsSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { platformContext } from '../platform-common/platform-context.js';
import type { PlatformAdminRoutesOptions } from '../platform.routes.js';
import { getEmailUsage } from './email-usage.service.js';

export const platformEmailUsageRoutes: FastifyPluginCallback<PlatformAdminRoutesOptions> = (
  app,
  options,
  done,
) => {
  const clock = options.now ?? (() => new Date());

  app.withTypeProvider<ZodTypeProvider>().get(
    `${API_BASE_PATH}${EMAIL_USAGE_ROUTE}`,
    {
      config: { access: 'platform' },
      schema: {
        params: organizationParamsSchema,
        querystring: emailUsageQuerySchema,
        response: { 200: emailUsageSchema },
      },
    },
    (request) =>
      getEmailUsage(platformContext(request, clock), request.params.id, request.query.month),
  );

  done();
};
