/**
 * Master admin login audit routes (contract: `@erp/shared` platform/platform-login-audit.ts). Both
 * `config.access: 'platform'`; reads only, on the API's own connection (see login-audit.repo.ts).
 *
 *   GET /api/platform/login-audit           list, every organization + the team, newest first
 *   GET /api/platform/login-audit/summary   today / 7 days / 30 days counts
 */
import {
  API_BASE_PATH,
  PLATFORM_LOGIN_AUDIT_ROUTES,
  platformLoginAuditListResponseSchema,
  platformLoginAuditQuerySchema,
  platformLoginAuditSummaryQuerySchema,
  platformLoginAuditSummarySchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { platformContext } from '../platform-common/platform-context.js';
import type { PlatformAdminRoutesOptions } from '../platform.routes.js';
import { listLoginAudit, summarizeLoginAudit } from './login-audit.service.js';

const url = (path: string) => `${API_BASE_PATH}${path}`;
const ACCESS = { access: 'platform' } as const;

export const platformLoginAuditRoutes: FastifyPluginCallback<PlatformAdminRoutesOptions> = (
  app,
  options,
  done,
) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const clock = options.now ?? (() => new Date());

  routes.get(
    url(PLATFORM_LOGIN_AUDIT_ROUTES.list),
    {
      config: ACCESS,
      schema: {
        querystring: platformLoginAuditQuerySchema,
        response: { 200: platformLoginAuditListResponseSchema },
      },
    },
    (request) => listLoginAudit(platformContext(request, clock), request.query),
  );

  routes.get(
    url(PLATFORM_LOGIN_AUDIT_ROUTES.summary),
    {
      config: ACCESS,
      schema: {
        querystring: platformLoginAuditSummaryQuerySchema,
        response: { 200: platformLoginAuditSummarySchema },
      },
    },
    (request) => summarizeLoginAudit(platformContext(request, clock), request.query.source),
  );

  done();
};
