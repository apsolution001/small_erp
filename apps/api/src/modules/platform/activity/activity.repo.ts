/**
 * Team activity log query (contract `platform/platform-activity.ts`): `platform_audit_log`, a
 * platform table, on the API's own connection (never `withTenant`). Logins, lockouts and logouts
 * are left out: the login audit shows them.
 */
import type {
  PlatformActivityListResponse,
  PlatformActivityType,
  platformActivityQuerySchema,
} from '@erp/shared';
import { and, desc, eq, like, notInArray, or, sql, type SQL } from 'drizzle-orm';
import type { z } from 'zod';
import type { Db } from '../../../db/client.js';
import {
  announcements,
  companies,
  platformAuditLog,
  platformUsers,
} from '../../../db/schema/index.js';
import { TEAM_LOGIN_ACTIONS } from '../login-audit/login-audit.repo.js';
import { indiaDayEnd, indiaDayStart } from '../platform-common/india-days.js';
import { describeActivity } from './activity-summary.js';

/** Action name patterns of each type. */
const TYPE_ACTIONS: Readonly<Record<PlatformActivityType, readonly string[]>> = {
  organizations: ['platform.organization.%', 'platform.auto_renewal.%'],
  users: ['platform.organization_user.%'],
  payments: ['platform.payment.%'],
  announcements: ['platform.announcement.%'],
  team: ['platform.user.%', 'platform.auth.password.%'],
  settings: ['platform.billing_settings.%', 'platform.email_settings.%'],
};

const LOGIN_ACTIONS = Object.values(TEAM_LOGIN_ACTIONS).flat();

type ActivityFilter = z.output<typeof platformActivityQuerySchema>;

function activityWhere(filter: ActivityFilter): SQL | undefined {
  const log = platformAuditLog;
  return and(
    notInArray(log.action, LOGIN_ACTIONS),
    filter.type && or(...TYPE_ACTIONS[filter.type].map((pattern) => like(log.action, pattern))),
    filter.memberId === undefined ? undefined : eq(log.platformUserId, filter.memberId),
    filter.companyId === undefined ? undefined : eq(log.companyId, filter.companyId),
    filter.from === undefined ? undefined : sql`${log.createdAt} >= ${indiaDayStart(filter.from)}`,
    filter.to === undefined ? undefined : sql`${log.createdAt} < ${indiaDayEnd(filter.to)}`,
  );
}

/** One page, newest first (`id` breaks ties, so pages never overlap). */
export async function listActivity(
  db: Db,
  filter: ActivityFilter,
): Promise<PlatformActivityListResponse> {
  const { page, pageSize } = filter;
  const where = activityWhere(filter);
  const [rows, total] = await Promise.all([
    db
      .select({
        id: platformAuditLog.id,
        createdAt: platformAuditLog.createdAt,
        action: platformAuditLog.action,
        changes: platformAuditLog.changes,
        outcome: platformAuditLog.outcome,
        ip: platformAuditLog.ip,
        member: { id: platformUsers.id, name: platformUsers.name },
        organization: { id: companies.id, name: companies.name },
        announcementTitle: announcements.title,
      })
      .from(platformAuditLog)
      .leftJoin(platformUsers, eq(platformUsers.id, platformAuditLog.platformUserId))
      .leftJoin(companies, eq(companies.id, platformAuditLog.companyId))
      .leftJoin(
        announcements,
        and(
          eq(platformAuditLog.entityType, 'announcement'),
          eq(announcements.id, platformAuditLog.entityId),
        ),
      )
      .where(where)
      .orderBy(desc(platformAuditLog.createdAt), desc(platformAuditLog.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.$count(platformAuditLog, where),
  ]);
  return {
    items: rows.map(({ action, changes, announcementTitle, createdAt, ...row }) => ({
      ...row,
      createdAt: createdAt.toISOString(),
      summary: describeActivity(action, changes, announcementTitle),
    })),
    total,
    page,
    pageSize,
  };
}
