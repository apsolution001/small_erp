/**
 * Master admin organization routes (contract: `@erp/shared` platform/organizations.ts). Every route
 * `config.access: 'platform'`.
 *
 *   GET  /api/platform/organizations               list (search, status, paging, sort)
 *   POST /api/platform/organizations               create with a free period (201, temp password once)
 *   GET  /api/platform/organizations/:id           detail
 *   POST /api/platform/organizations/:id/suspend   suspend (reason required)
 *   POST /api/platform/organizations/:id/unsuspend unsuspend
 *   POST /api/platform/organizations/:id/seats     seats without a payment (free period; 4 → 5 paid)
 *   POST /api/platform/organizations/:id/extend    extend a trial / free period (reason required)
 *   POST /api/platform/organizations/:id/auto-renewal/cancel  turn the Razorpay auto-renewal off
 *   GET  /api/platform/organizations/:id/audit     platform audit trail of the organization
 */
import {
  API_BASE_PATH,
  companySubscriptionSchema,
  organizationCreateInputSchema,
  organizationCreateResultSchema,
  organizationDetailSchema,
  organizationExtendInputSchema,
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
import { turnOffAutoRenewal } from './organization-auto-renewal.js';
import { createFreeOrganization } from './organization-create.service.js';
import {
  changeSeats,
  extendPeriod,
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
    url(PLATFORM_ORGANIZATION_ROUTES.create),
    {
      config: ACCESS,
      schema: {
        body: organizationCreateInputSchema,
        response: { 201: organizationCreateResultSchema },
      },
    },
    async (request, reply) => {
      const created = await createFreeOrganization(platformContext(request, clock), request.body);
      // The temporary password is in this answer only: never cache it anywhere on the way.
      return reply.code(201).header('cache-control', 'no-store').send(created);
    },
  );

  routes.post(
    url(PLATFORM_ORGANIZATION_ROUTES.extend),
    {
      config: ACCESS,
      schema: {
        params: organizationParamsSchema,
        body: organizationExtendInputSchema,
        response: { 200: companySubscriptionSchema },
      },
    },
    (request) => extendPeriod(platformContext(request, clock), request.params.id, request.body),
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
      suspendOrganization(
        platformContext(request, clock),
        app.razorpay,
        request.params.id,
        request.body.reason,
      ),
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

  routes.post(
    url(PLATFORM_ORGANIZATION_ROUTES.cancelAutoRenewal),
    {
      config: ACCESS,
      schema: { params: organizationParamsSchema, response: { 200: organizationDetailSchema } },
    },
    async (request) => {
      const ctx = platformContext(request, clock);
      await turnOffAutoRenewal(ctx, app.razorpay, request.params.id);
      return getOrganizationDetail(ctx, request.params.id);
    },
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
