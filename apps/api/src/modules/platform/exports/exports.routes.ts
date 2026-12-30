/** Excel exports of the master admin lists (contract `platform/platform-exports.ts`). */
import {
  API_BASE_PATH,
  organizationListQuerySchema,
  PLATFORM_EXPORT_ROUTES,
  platformLoginAuditQuerySchema,
  platformPaymentListQuerySchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { sendXlsx, toXlsx, xlsxFileName } from '../../../core/export/xlsx.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { listLoginAudit } from '../login-audit/login-audit.service.js';
import { listOrganizationsPage } from '../organizations/organizations.service.js';
import { listPayments } from '../payments/payments.repo.js';
import { platformContext } from '../platform-common/platform-context.js';
import type { PlatformAdminRoutesOptions } from '../platform.routes.js';
import { LOGIN_AUDIT_COLUMNS, ORGANIZATION_COLUMNS, PAYMENT_COLUMNS } from './export-columns.js';
import { exportRows } from './export-rows.js';

const url = (path: string) => `${API_BASE_PATH}${path}`;
const ACCESS = { access: 'platform' } as const;

export const platformExportRoutes: FastifyPluginCallback<PlatformAdminRoutesOptions> = (
  app,
  options,
  done,
) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const clock = options.now ?? (() => new Date());

  routes.get(
    url(PLATFORM_EXPORT_ROUTES.organizations),
    { config: ACCESS, schema: { querystring: organizationListQuerySchema } },
    async (request, reply) => {
      const ctx = platformContext(request, clock);
      const rows = await exportRows((paging) =>
        listOrganizationsPage(ctx, { ...request.query, ...paging }),
      );
      const xlsx = await toXlsx(ORGANIZATION_COLUMNS, rows, 'Organizations');
      return sendXlsx(reply, xlsxFileName('organizations'), xlsx);
    },
  );

  routes.get(
    url(PLATFORM_EXPORT_ROUTES.payments),
    { config: ACCESS, schema: { querystring: platformPaymentListQuerySchema } },
    async (request, reply) => {
      const ctx = platformContext(request, clock);
      const rows = await exportRows((paging) =>
        listPayments(ctx.db, { ...request.query, ...paging }, null),
      );
      const xlsx = await toXlsx(PAYMENT_COLUMNS, rows, 'Payments');
      return sendXlsx(reply, xlsxFileName('subscription-payments'), xlsx);
    },
  );

  routes.get(
    url(PLATFORM_EXPORT_ROUTES.loginAudit),
    { config: ACCESS, schema: { querystring: platformLoginAuditQuerySchema } },
    async (request, reply) => {
      const ctx = platformContext(request, clock);
      const rows = await exportRows((paging) =>
        listLoginAudit(ctx, { ...request.query, ...paging }),
      );
      const xlsx = await toXlsx(LOGIN_AUDIT_COLUMNS, rows, 'Login audit');
      return sendXlsx(reply, xlsxFileName('login-audit'), xlsx);
    },
  );

  done();
};
