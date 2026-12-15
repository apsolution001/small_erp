/**
 * One read-only route per catalogue widget, generated from the shared definition:
 *
 *   GET /api/dashboard/widgets/<id>   200 the kind's data (`widget-data.ts`)   403 without <screen>.view
 *
 * The permission is the widget's screen `view` (Admin has all), declared in `config.access` like
 * every route, so the access hook checks (and audits a denial) before the loader runs. The data is
 * always the session company's (`withTenant`).
 */
import {
  API_BASE_PATH,
  DASHBOARD_ROUTES,
  DASHBOARD_WIDGET_IDS,
  DASHBOARD_WIDGETS,
  WIDGET_DATA_SCHEMAS,
  widgetPermission,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import { loadWidget } from './dashboard-widgets.service.js';

export const dashboardWidgetRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  for (const id of DASHBOARD_WIDGET_IDS) {
    routes.get(
      `${API_BASE_PATH}${DASHBOARD_ROUTES.widget(id)}`,
      {
        config: { access: { permission: widgetPermission(id) } },
        schema: { response: { 200: WIDGET_DATA_SCHEMAS[DASHBOARD_WIDGETS[id].kind] } },
      },
      (request) => loadWidget(serviceContext(request), id),
    );
  }

  done();
};
