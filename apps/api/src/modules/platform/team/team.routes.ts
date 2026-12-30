/** Cipherverse team routes (contract `platform/platform-team.ts`), all `config.access: 'platform'`. */
import {
  API_BASE_PATH,
  issuedPasswordSchema,
  PLATFORM_TEAM_ROUTES,
  teamMemberInputSchema,
  teamMemberListQuerySchema,
  teamMemberListResponseSchema,
  teamMemberParamsSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import {
  platformContext,
  type PlatformServiceContext,
} from '../platform-common/platform-context.js';
import type { PlatformAdminRoutesOptions } from '../platform.routes.js';
import { listTeam } from './team.repo.js';
import {
  addTeamMember,
  logOutTeamMember,
  resetTeamMemberPassword,
  setTeamMemberActive,
} from './team.service.js';

const url = (path: string) => `${API_BASE_PATH}${path}`;
const ACCESS = { access: 'platform' } as const;

type Action = (ctx: PlatformServiceContext, id: string) => Promise<void>;

const ACTIONS: readonly [path: string, action: Action][] = [
  [PLATFORM_TEAM_ROUTES.deactivate, (ctx, id) => setTeamMemberActive(ctx, id, false)],
  [PLATFORM_TEAM_ROUTES.activate, (ctx, id) => setTeamMemberActive(ctx, id, true)],
  [PLATFORM_TEAM_ROUTES.logout, logOutTeamMember],
];

export const platformTeamRoutes: FastifyPluginCallback<PlatformAdminRoutesOptions> = (
  app,
  options,
  done,
) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const clock = options.now ?? (() => new Date());

  routes.get(
    url(PLATFORM_TEAM_ROUTES.list),
    {
      config: ACCESS,
      schema: {
        querystring: teamMemberListQuerySchema,
        response: { 200: teamMemberListResponseSchema },
      },
    },
    (request) => listTeam(platformContext(request, clock).db, request.query),
  );

  // The two answers with a password are never cached anywhere on the way.
  routes.post(
    url(PLATFORM_TEAM_ROUTES.create),
    {
      config: ACCESS,
      schema: { body: teamMemberInputSchema, response: { 201: issuedPasswordSchema } },
    },
    async (request, reply) => {
      const answer = await addTeamMember(platformContext(request, clock), request.body);
      return reply.code(201).header('cache-control', 'no-store').send(answer);
    },
  );

  routes.post(
    url(PLATFORM_TEAM_ROUTES.resetPassword),
    {
      config: ACCESS,
      schema: { params: teamMemberParamsSchema, response: { 200: issuedPasswordSchema } },
    },
    async (request, reply) => {
      const answer = await resetTeamMemberPassword(
        platformContext(request, clock),
        request.params.id,
      );
      return reply.header('cache-control', 'no-store').send(answer);
    },
  );

  for (const [path, action] of ACTIONS) {
    routes.post(
      url(path),
      { config: ACCESS, schema: { params: teamMemberParamsSchema } },
      async (request, reply) => {
        await action(platformContext(request, clock), request.params.id);
        return reply.code(204).send();
      },
    );
  }

  done();
};
