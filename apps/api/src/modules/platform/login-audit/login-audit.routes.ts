/**
 * Master admin login audit routes (contract: `@erp/shared` platform/platform-login-audit.ts). All
 * `config.access: 'platform'`; reads only, on the API's own connection (see login-audit.repo.ts).
 *
 *   GET /api/platform/login-audit           list, every organization + the team, newest first
 *   GET /api/platform/login-audit/summary   today / 7 days / 30 days counts
 *   GET /api/platform/login-audit/alerts    today's suspicious IP addresses and lockouts
 */
import {
  API_BASE_PATH,
  PLATFORM_LOGIN_AUDIT_ROUTES,
  platformLoginAuditListResponseSchema,
  platformLoginAuditQuerySchema,
  platformLoginAuditSummaryQuerySchema,
  platformLoginAuditSummarySchema,
  SECURITY_ALERTS_ROUTE,
  securityAlertsSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { platformContext } from '../platform-common/platform-context.js';
import type { PlatformAdminRoutesOptions } from '../platform.routes.js';
import { listLoginAudit, summarizeLoginAudit } from './login-audit.service.js';
import { getSecurityAlerts } from './security-alerts.service.js';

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

  routes.get(
    url(SECURITY_ALERTS_ROUTE),
    { config: ACCESS, schema: { response: { 200: securityAlertsSchema } } },
    (request) => getSecurityAlerts(platformContext(request, clock)),
  );

  done();
};
