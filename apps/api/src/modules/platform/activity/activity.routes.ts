/** Team activity log route (contract `platform/platform-activity.ts`), `config.access: 'platform'`. */
import {
  API_BASE_PATH,
  PLATFORM_ACTIVITY_ROUTE,
  platformActivityListResponseSchema,
  platformActivityQuerySchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { listActivity } from './activity.repo.js';

export const platformActivityRoutes: FastifyPluginCallback = (app, _options, done) => {
  app.withTypeProvider<ZodTypeProvider>().get(
    `${API_BASE_PATH}${PLATFORM_ACTIVITY_ROUTE}`,
    {
      config: { access: 'platform' },
      schema: {
        querystring: platformActivityQuerySchema,
        response: { 200: platformActivityListResponseSchema },
      },
    },
    (request) => listActivity(app.db, request.query),
  );
  done();
};
