/**
 * `GET /api/platform/dashboard` (contract: `@erp/shared` platform/platform-dashboard.ts).
 * `config.access: 'platform'`.
 */
import { API_BASE_PATH, PLATFORM_DASHBOARD_ROUTES, platformDashboardSchema } from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { platformContext } from '../platform-common/platform-context.js';
import type { PlatformAdminRoutesOptions } from '../platform.routes.js';
import { getDashboard } from './dashboard.service.js';

export const platformDashboardRoutes: FastifyPluginCallback<PlatformAdminRoutesOptions> = (
  app,
  options,
  done,
) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const clock = options.now ?? (() => new Date());

  routes.get(
    `${API_BASE_PATH}${PLATFORM_DASHBOARD_ROUTES.summary}`,
    {
      config: { access: 'platform' },
      schema: { response: { 200: platformDashboardSchema } },
    },
    (request) => getDashboard(platformContext(request, clock)),
  );

  done();
};
