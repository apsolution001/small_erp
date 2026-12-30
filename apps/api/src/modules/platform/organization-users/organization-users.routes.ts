/**
 * Actions on a user of an organization (contract `platform/platform-organization-users.ts`), every
 * one `config.access: 'platform'`. The users themselves are listed in the organization's detail.
 */
import {
  API_BASE_PATH,
  organizationUserParamsSchema,
  organizationUserPasswordSchema,
  PLATFORM_ORGANIZATION_USER_ROUTES,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import {
  platformContext,
  type PlatformServiceContext,
} from '../platform-common/platform-context.js';
import type { PlatformAdminRoutesOptions } from '../platform.routes.js';
import {
  logOutOrganizationUser,
  resetOrganizationUserPassword,
  setOrganizationUserActive,
  type OrganizationUserTarget,
} from './organization-users.service.js';

type Action = (ctx: PlatformServiceContext, where: OrganizationUserTarget) => Promise<void>;

const ACTIONS: readonly [path: string, action: Action][] = [
  [
    PLATFORM_ORGANIZATION_USER_ROUTES.deactivate,
    (ctx, where) => setOrganizationUserActive(ctx, where, false),
  ],
  [
    PLATFORM_ORGANIZATION_USER_ROUTES.activate,
    (ctx, where) => setOrganizationUserActive(ctx, where, true),
  ],
  [PLATFORM_ORGANIZATION_USER_ROUTES.logout, logOutOrganizationUser],
];

export const platformOrganizationUserRoutes: FastifyPluginCallback<PlatformAdminRoutesOptions> = (
  app,
  options,
  done,
) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const clock = options.now ?? (() => new Date());

  for (const [path, action] of ACTIONS) {
    routes.post(
      `${API_BASE_PATH}${path}`,
      {
        config: { access: 'platform' },
        schema: { params: organizationUserParamsSchema },
      },
      async (request, reply) => {
        await action(platformContext(request, clock), request.params);
        return reply.code(204).send();
      },
    );
  }

  routes.post(
    `${API_BASE_PATH}${PLATFORM_ORGANIZATION_USER_ROUTES.resetPassword}`,
    {
      config: { access: 'platform' },
      schema: {
        params: organizationUserParamsSchema,
        response: { 200: organizationUserPasswordSchema },
      },
    },
    async (request, reply) => {
      const answer = await resetOrganizationUserPassword(
        platformContext(request, clock),
        request.params,
      );
      // The password is in this answer only: never cache it anywhere on the way.
      return reply.header('cache-control', 'no-store').send(answer);
    },
  );

  done();
};
