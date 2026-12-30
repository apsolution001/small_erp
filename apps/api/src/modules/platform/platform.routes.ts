/**
 * The Cipherverse master admin API (owner decisions 2026-12-15, SecondBrain
 * `projects/SmallERP/decisions/2026-12-15-master-admin-billing`): ONE plugin registering every
 * `/api/platform/*` route except the platform login (core/platform/platform-auth.routes.ts).
 *
 *   app.register(platformAdminRoutes);            // in buildApp, after the access plugin
 *   app.register(platformAdminRoutes, { now });   // tests: a fixed clock
 *
 * Rules every route here follows:
 * - `config: { access: 'platform' }` (a platform session without a pending password change; the
 *   one access hook enforces it before the body is read), then `requirePlatformUser(request)`
 *   through `platformContext()`;
 * - platform tables are used on `app.db` / `app.db.transaction`, never `withTenant`; every write is
 *   one transaction with its `writePlatformAudit` row;
 * - organization data is only COUNTED (users, records) or summarised (last login), never returned,
 *   and rows behind FORCE RLS are read through read-only tenant transactions
 *   (platform-common/tenant-reads.ts).
 *
 * Features: organizations/ (list, detail, suspend, seats, audit), organization-users/ (deactivate,
 * activate, reset password, log out: the one place that changes organization data after creation,
 * with the organization's own rules), payments/ (list, quote, record,
 * cancel, receipt / GST invoice PDF), billing-settings/ (the seller on those invoices), due/ (whom to follow up), dashboard/, login-audit/ (every organization's
 * and the team's logins: auth events only, read through the 0039 policy, never a tenant).
 * email-usage/ (emails sent per organization and user), team/ (the Cipherverse team's own logins),
 * sessions/ (who is logged in to an organization, who is online), activity/ (what the team did), exports/ (Excel of the lists). Shared rules: platform-common/.
 */
import type { FastifyPluginAsync } from 'fastify';
import { platformActivityRoutes } from './activity/activity.routes.js';
import { platformBillingSettingsRoutes } from './billing-settings/billing-settings.routes.js';
import { platformDashboardRoutes } from './dashboard/dashboard.routes.js';
import { platformDueRoutes } from './due/due.routes.js';
import { platformAnnouncementRoutes } from './announcements/announcements.routes.js';
import { platformEmailSettingsRoutes } from './email-settings/email-settings.routes.js';
import { platformExportRoutes } from './exports/exports.routes.js';
import { platformEmailUsageRoutes } from './email-usage/email-usage.routes.js';
import { platformLoginAuditRoutes } from './login-audit/login-audit.routes.js';
import { platformOrganizationUserRoutes } from './organization-users/organization-users.routes.js';
import { platformOrganizationRoutes } from './organizations/organizations.routes.js';
import { platformPaymentRoutes } from './payments/payments.routes.js';
import { platformSessionRoutes } from './sessions/sessions.routes.js';
import { platformTeamRoutes } from './team/team.routes.js';

export interface PlatformAdminRoutesOptions {
  /** Clock (tests). Default: the real time. */
  now?: () => Date;
}

export const platformAdminRoutes: FastifyPluginAsync<PlatformAdminRoutesOptions> = async (
  app,
  options,
) => {
  const shared = options.now === undefined ? {} : { now: options.now };
  await app.register(platformOrganizationRoutes, shared);
  await app.register(platformOrganizationUserRoutes, shared);
  await app.register(platformSessionRoutes, shared);
  await app.register(platformPaymentRoutes, shared);
  await app.register(platformDueRoutes, shared);
  await app.register(platformDashboardRoutes, shared);
  await app.register(platformLoginAuditRoutes, shared);
  await app.register(platformAnnouncementRoutes, shared);
  await app.register(platformEmailSettingsRoutes, shared);
  await app.register(platformEmailUsageRoutes, shared);
  await app.register(platformBillingSettingsRoutes, shared);
  await app.register(platformTeamRoutes, shared);
  await app.register(platformActivityRoutes);
  await app.register(platformExportRoutes, shared);
};
