/**
 * Excel (.xlsx) exports of the master admin lists (SecondBrain `projects/SmallERP/active/
 * admin-panel-upgrade` B6), `config.access: 'platform'`, under `/api`. Each takes the query of its
 * list and returns every row of those filters, in list order; paging is ignored:
 *
 *   GET /platform/organizations/export   OrganizationListQuery
 *   GET /platform/payments/export        PlatformPaymentListQuery
 *   GET /platform/login-audit/export     PlatformLoginAuditQuery (without dates: the last 7 days)
 *
 * More than `PLATFORM_EXPORT_MAX_ROWS` rows: 409 `not_allowed`, never a file with rows missing.
 */
import { PLATFORM_BASE_PATH } from './platform-auth.js';

export const PLATFORM_EXPORT_ROUTES = {
  organizations: `${PLATFORM_BASE_PATH}/organizations/export`,
  payments: `${PLATFORM_BASE_PATH}/payments/export`,
  loginAudit: `${PLATFORM_BASE_PATH}/login-audit/export`,
} as const;
export type PlatformExport = keyof typeof PLATFORM_EXPORT_ROUTES;

export const PLATFORM_EXPORT_MAX_ROWS = 50_000;
