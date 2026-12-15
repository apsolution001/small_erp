/**
 * The signed-in user's own dashboard layout (contract `dashboard/layout.ts`). No id in the URL: the
 * layout is always the session user's, in the session's company. Open to every signed-in user
 * (`authenticated`): it is their own preference; the widgets in it are limited to their permissions.
 *
 *   GET  /api/dashboard/layout         200 DashboardLayout
 *   PUT  /api/dashboard/layout         200 DashboardLayout     body { items }      400 invalid layout
 *   POST /api/dashboard/layout/reset   200 DashboardLayout     body { preset }     400 unknown preset
 */
import {
  API_BASE_PATH,
  DASHBOARD_ROUTES,
  dashboardLayoutResponseSchema,
  resetDashboardLayoutRequestSchema,
  saveDashboardLayoutRequestSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { requireAuth } from '../../../core/auth/guard.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import {
  getDashboardLayout,
  resetDashboardLayout,
  saveDashboardLayout,
} from './dashboard-layout.service.js';

const LAYOUT = `${API_BASE_PATH}${DASHBOARD_ROUTES.layout}`;
const RESET = `${API_BASE_PATH}${DASHBOARD_ROUTES.resetLayout}`;

export const dashboardLayoutRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    LAYOUT,
    {
      config: { access: 'authenticated' },
      schema: { response: { 200: dashboardLayoutResponseSchema } },
    },
    (request) => getDashboardLayout(serviceContext(request), requireAuth(request)),
  );

  routes.put(
    LAYOUT,
    {
      config: { access: 'authenticated' },
      schema: {
        body: saveDashboardLayoutRequestSchema,
        response: { 200: dashboardLayoutResponseSchema },
      },
    },
    (request) => saveDashboardLayout(serviceContext(request), requireAuth(request), request.body),
  );

  routes.post(
    RESET,
    {
      config: { access: 'authenticated' },
      schema: {
        body: resetDashboardLayoutRequestSchema,
        response: { 200: dashboardLayoutResponseSchema },
      },
    },
    (request) =>
      resetDashboardLayout(serviceContext(request), requireAuth(request), request.body.preset),
  );

  done();
};
