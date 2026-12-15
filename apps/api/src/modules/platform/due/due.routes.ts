/**
 * `GET /api/platform/payments/due` (contract: `@erp/shared` platform/platform-payments.ts): whom
 * to follow up (due-window.ts), paged, soonest first. `config.access: 'platform'`.
 */
import {
  API_BASE_PATH,
  PLATFORM_PAYMENT_ROUTES,
  platformDueListQuerySchema,
  platformDueListResponseSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { platformContext } from '../platform-common/platform-context.js';
import type { PlatformAdminRoutesOptions } from '../platform.routes.js';
import { listDuePage } from './due.service.js';

export const platformDueRoutes: FastifyPluginCallback<PlatformAdminRoutesOptions> = (
  app,
  options,
  done,
) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const clock = options.now ?? (() => new Date());

  routes.get(
    `${API_BASE_PATH}${PLATFORM_PAYMENT_ROUTES.due}`,
    {
      config: { access: 'platform' },
      schema: {
        querystring: platformDueListQuerySchema,
        response: { 200: platformDueListResponseSchema },
      },
    },
    (request) => listDuePage(platformContext(request, clock), request.query),
  );

  done();
};
