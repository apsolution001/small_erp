/**
 * Company settings routes (contract `masters/company.ts`, permissions `masters.company.*`). There
 * is no id in the URL: the company is always the signed-in user's own (multi-tenant-rules skill).
 *
 *   GET   /api/settings/company   details + document number prefixes   masters.company.view
 *   PATCH /api/settings/company   full details + all 15 prefixes       masters.company.edit
 *
 * The company logo is not part of this API yet (no file upload in the stack).
 */
import { API_BASE_PATH, companySettingsInputSchema, companySettingsSchema } from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import { getCompanySettings, updateCompanySettings } from './company.service.js';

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

  done();
};
