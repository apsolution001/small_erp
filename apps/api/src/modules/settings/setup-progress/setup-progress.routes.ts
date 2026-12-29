/**
 * GET /api/settings/setup-progress: the "Getting started" list of the dashboard. Read-only, always
 * the signed-in user's own company; needs `masters.company.view`.
 */
import { API_BASE_PATH, SETUP_PROGRESS_ROUTE, setupProgressSchema } from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import { getSetupProgress } from './setup-progress.service.js';

export const setupProgressRoutes: FastifyPluginCallback = (app, _options, done) => {
  app.withTypeProvider<ZodTypeProvider>().get(
    `${API_BASE_PATH}${SETUP_PROGRESS_ROUTE}`,
    {
      config: { access: { permission: 'masters.company.view' } },
      schema: { response: { 200: setupProgressSchema } },
    },
    (request) => getSetupProgress(serviceContext(request)),
  );

  done();
};
