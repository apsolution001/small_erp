/**
 * Last use and health of organizations as SQL (rule: `@erp/shared`
 * platform/platform-organization-health.ts), one place for the list, its filter, the organization
 * page and the dashboard count. Every query using it must join `companies` with
 * `company_subscriptions`. `user` has no RLS, and only its time is read.
 */
import { AT_RISK_DAYS, USAGE_DAYS, type OrganizationHealth } from '@erp/shared';
import { and, count, eq, gte, sql, type SQL } from 'drizzle-orm';
import type { Db } from '../../../db/client.js';
import { companies, companySubscriptions, user } from '../../../db/schema/index.js';
import { statusCase, type StatusDay } from './subscription-status-sql.js';

const DAY_MS = 24 * 60 * 60_000;

function daysBefore(now: Date, days: number): Date {
  return new Date(now.getTime() - days * DAY_MS);
}

/** Start of the period of "active users" and "records added". */
export function usageSince(now: Date): Date {
  return daysBefore(now, USAGE_DAYS);
}

/** Last time any user of the organization in the row used the app; null when nobody did. */
export const lastUsedAt = sql`(select max(${user.lastSeenAt}) from ${user} where ${user.companyId} = ${companies.id})`;

/** `lastUsedAt` as a selected column. */
export const lastUsedColumn = sql<Date | null>`${lastUsedAt}`.mapWith(
  (value: string): Date | null => new Date(value),
);

export function healthCase(day: StatusDay, now: Date): SQL<OrganizationHealth | null> {
  return sql<OrganizationHealth | null>`(case
    when ${statusCase(day)} in ('suspended', 'expired') then null
    when coalesce(${lastUsedAt}, ${companies.createdAt}) < ${daysBefore(now, AT_RISK_DAYS).toISOString()}::timestamptz then 'at_risk'
    else 'healthy' end)`;
}

export function healthIs(health: OrganizationHealth, day: StatusDay, now: Date): SQL {
  return sql`${healthCase(day, now)} = ${health}::text`;
}

export async function countAtRisk(db: Db, day: StatusDay, now: Date): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(companies)
    .innerJoin(companySubscriptions, eq(companySubscriptions.companyId, companies.id))
    .where(healthIs('at_risk', day, now));
  return row?.n ?? 0;
}

/** Health, last use and recently active users of one organization. */
export async function findUsage(
  db: Db,
  companyId: string,
  day: StatusDay,
  now: Date,
): Promise<{ health: OrganizationHealth | null; lastUsedAt: Date | null; activeUsers: number }> {
  const [row] = await db
    .select({ health: healthCase(day, now), lastUsedAt: lastUsedColumn })
    .from(companies)
    .innerJoin(companySubscriptions, eq(companySubscriptions.companyId, companies.id))
    .where(eq(companies.id, companyId));
  const activeUsers = await db.$count(
    user,
    and(eq(user.companyId, companyId), gte(user.lastSeenAt, usageSince(now))),
  );
  return { health: row?.health ?? null, lastUsedAt: row?.lastUsedAt ?? null, activeUsers };
}
