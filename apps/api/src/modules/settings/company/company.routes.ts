/**
 * Company settings routes (contract `masters/company.ts`, permissions `masters.company.*`). There
 * is no id in the URL: the company is always the signed-in user's own (multi-tenant-rules skill).
 *
 *   GET   /api/settings/company   details + document number prefixes   masters.company.view
 *   PATCH /api/settings/company   full details + all 15 prefixes       masters.company.edit
 *   PUT   /api/settings/company/sales-posting      sales posting switches     masters.company.edit
 *   PUT   /api/settings/company/purchase-posting   purchase posting switches  masters.company.edit
 *   PUT   /api/settings/company/email-alerts       email alert switches       masters.company.edit
 *
 * The logo (upload, remove, read) is in company-logo.routes.ts, registered from here in its own
 * context so its multipart parser stays local to it.
 */
import {
  API_BASE_PATH,
  companySettingsInputSchema,
  companySettingsSchema,
  emailAlertsSchema,
  purchasePostingSchema,
  salesPostingSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import { companyLogoRoutes } from './company-logo.routes.js';
import { getCompanySettings, updateCompanySettings } from './company.service.js';
import { saveEmailAlerts } from './email-alerts.service.js';
import { savePurchasePosting } from './purchase-posting.service.js';
import { saveSalesPosting } from './sales-posting.service.js';

const BASE = `${API_BASE_PATH}/settings/company`;

export const companySettingsRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'masters.company.view' } },
      schema: { response: { 200: companySettingsSchema } },
    },
    (request) => getCompanySettings(serviceContext(request)),
  );

  routes.patch(
    BASE,
    {
      config: { access: { permission: 'masters.company.edit' } },
      schema: { body: companySettingsInputSchema, response: { 200: companySettingsSchema } },
    },
    (request) => updateCompanySettings(serviceContext(request), request.body),
  );

  routes.put(
    `${BASE}/sales-posting`,
    {
      config: { access: { permission: 'masters.company.edit' } },
      schema: { body: salesPostingSchema, response: { 200: salesPostingSchema } },
    },
    (request) => saveSalesPosting(serviceContext(request), request.body),
  );

  routes.put(
    `${BASE}/purchase-posting`,
    {
      config: { access: { permission: 'masters.company.edit' } },
      schema: { body: purchasePostingSchema, response: { 200: purchasePostingSchema } },
    },
    (request) => savePurchasePosting(serviceContext(request), request.body),
  );

  routes.put(
    `${BASE}/email-alerts`,
    {
      config: { access: { permission: 'masters.company.edit' } },
      schema: { body: emailAlertsSchema, response: { 200: emailAlertsSchema } },
    },
    (request) => saveEmailAlerts(serviceContext(request), request.body),
  );

  void app.register(companyLogoRoutes);

  done();
};
