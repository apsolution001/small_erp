/**
 * Master admin organization routes (contract: `@erp/shared` platform/organizations.ts). Every route
 * `config.access: 'platform'`.
 *
 *   GET  /api/platform/organizations               list (search, status, paging, sort)
 *   GET  /api/platform/organizations/:id           detail
 *   POST /api/platform/organizations/:id/suspend   suspend (reason required)
 *   POST /api/platform/organizations/:id/unsuspend unsuspend
 *   POST /api/platform/organizations/:id/seats     free seat change (4 → 5 users only)
 *   GET  /api/platform/organizations/:id/audit     platform audit trail of the organization
 */
import {
  API_BASE_PATH,
  companySubscriptionSchema,
  organizationDetailSchema,
  organizationListQuerySchema,
  organizationListResponseSchema,
  organizationParamsSchema,
  organizationSeatsInputSchema,
  organizationSuspendInputSchema,
  PLATFORM_ORGANIZATION_ROUTES,
  platformAuditListResponseSchema,
  platformAuditQuerySchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { platformContext } from '../platform-common/platform-context.js';
import type { PlatformAdminRoutesOptions } from '../platform.routes.js';
import { assertOrganizationExists } from '../platform-common/billing-snapshot.js';
import { listOrganizationAudit } from './organization-audit.js';
import {
  changeSeats,
  getOrganizationDetail,
  listOrganizationsPage,
  suspendOrganization,
  unsuspendOrganization,
} from './organizations.service.js';

const url = (path: string) => `${API_BASE_PATH}${path}`;
const ACCESS = { access: 'platform' } as const;

export const platformOrganizationRoutes: FastifyPluginCallback<PlatformAdminRoutesOptions> = (
  app,
  options,
  done,
) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const clock = options.now ?? (() => new Date());

  routes.get(
    url(PLATFORM_ORGANIZATION_ROUTES.list),
    {
      config: ACCESS,
      schema: {
        querystring: organizationListQuerySchema,
        response: { 200: organizationListResponseSchema },
      },
    },
    (request) => listOrganizationsPage(platformContext(request, clock), request.query),
  );

  routes.get(
    url(PLATFORM_ORGANIZATION_ROUTES.detail),
    {
      config: ACCESS,
      schema: { params: organizationParamsSchema, response: { 200: organizationDetailSchema } },
    },
    (request) => getOrganizationDetail(platformContext(request, clock), request.params.id),
  );

  routes.post(
    url(PLATFORM_ORGANIZATION_ROUTES.suspend),
    {
      config: ACCESS,
      schema: {
        params: organizationParamsSchema,
        body: organizationSuspendInputSchema,
        response: { 200: companySubscriptionSchema },
      },
    },
    (request) =>
      suspendOrganization(platformContext(request, clock), request.params.id, request.body.reason),
  );

  routes.post(
    url(PLATFORM_ORGANIZATION_ROUTES.unsuspend),
    {
      config: ACCESS,
      schema: { params: organizationParamsSchema, response: { 200: companySubscriptionSchema } },
    },
    (request) => unsuspendOrganization(platformContext(request, clock), request.params.id),
  );

  routes.post(
    url(PLATFORM_ORGANIZATION_ROUTES.seats),
    {
      config: ACCESS,
      schema: {
        params: organizationParamsSchema,
        body: organizationSeatsInputSchema,
        response: { 200: companySubscriptionSchema },
      },
    },
    (request) =>
      changeSeats(platformContext(request, clock), request.params.id, request.body.seats),
  );

  routes.get(
    url(PLATFORM_ORGANIZATION_ROUTES.audit),
    {
      config: ACCESS,
      schema: {
        params: organizationParamsSchema,
        querystring: platformAuditQuerySchema,
        response: { 200: platformAuditListResponseSchema },
      },
    },
    async (request) => {
      const ctx = platformContext(request, clock);
      await assertOrganizationExists(ctx.db, request.params.id);
      return listOrganizationAudit(ctx.db, request.params.id, request.query);
    },
  );

  done();
};
