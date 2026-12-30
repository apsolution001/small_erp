/** Who is logged in to an organization (contract `platform/platform-sessions.ts`). */
import {
  API_BASE_PATH,
  ORGANIZATION_SESSIONS_ROUTE,
  organizationParamsSchema,
  organizationSessionsSchema,
  type OrganizationSessions,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { describeDevice } from '../login-audit/device.js';
import { assertOrganizationExists } from '../platform-common/billing-snapshot.js';
import {
  platformContext,
  type PlatformServiceContext,
} from '../platform-common/platform-context.js';
import type { PlatformAdminRoutesOptions } from '../platform.routes.js';
import { findOrganizationSessions, onlineSince } from './sessions.repo.js';

async function getOrganizationSessions(
  ctx: PlatformServiceContext,
  organizationId: string,
): Promise<OrganizationSessions> {
  await assertOrganizationExists(ctx.db, organizationId);
  const rows = await findOrganizationSessions(ctx.db, organizationId, ctx.now);
  const since = onlineSince(ctx.now);
  return {
    items: rows.map(({ userAgent, ...row }) => ({
      ...row,
      device: describeDevice(userAgent),
      loggedInAt: row.loggedInAt.toISOString(),
      lastSeenAt: row.lastSeenAt.toISOString(),
      online: row.lastSeenAt > since,
    })),
  };
}

export const platformSessionRoutes: FastifyPluginCallback<PlatformAdminRoutesOptions> = (
  app,
  options,
  done,
) => {
  const clock = options.now ?? (() => new Date());

  app.withTypeProvider<ZodTypeProvider>().get(
    `${API_BASE_PATH}${ORGANIZATION_SESSIONS_ROUTE}`,
    {
      config: { access: 'platform' },
      schema: { params: organizationParamsSchema, response: { 200: organizationSessionsSchema } },
    },
    (request) => getOrganizationSessions(platformContext(request, clock), request.params.id),
  );

  done();
};
