/**
 * Duplicate mobile / email warning route (contract `masters/contact-duplicates.ts`).
 *
 *   GET /api/masters/contact-duplicates?mobile=&email=&excludeType=&excludeId=   signed in*
 *
 * * Any signed-in user of the company may ask (dropdown-style rule): the customer, supplier, lead
 *   and contact person forms all show the warning. Inside, only the kinds the user may view are
 *   searched (`contact-duplicates.service.ts`), so the answer never names a hidden kind.
 */
import {
  API_BASE_PATH,
  contactDuplicatesQuerySchema,
  contactDuplicatesResponseSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { requireAuth } from '../../../core/auth/guard.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import { findContactDuplicates } from './contact-duplicates.service.js';

const BASE = `${API_BASE_PATH}/masters/contact-duplicates`;

export const contactDuplicateRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: 'authenticated' },
      schema: {
        querystring: contactDuplicatesQuerySchema,
        response: { 200: contactDuplicatesResponseSchema },
      },
    },
    (request) =>
      findContactDuplicates(serviceContext(request), requireAuth(request), request.query),
  );

  done();
};
