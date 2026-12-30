/**
 * Organization queries of the master admin on the API's own connection. Only tables the owner can
 * read without a tenant: `companies`, `company_subscriptions` (RLS not forced) and `user` (no RLS;
 * only counted here). Anything behind FORCE RLS (roles, audit_log, business tables) is read in
 * organization-tenant.repo.ts through a read-only tenant transaction.
 */
import { and, asc, count, desc, eq, sql, type SQL } from 'drizzle-orm';
import type { OrganizationHealth, organizationListQuerySchema } from '@erp/shared';
import type { z } from 'zod';
import { searchCondition } from '../../../core/list/list-page.js';
import type { Db } from '../../../db/client.js';
import { companies, companySubscriptions, user } from '../../../db/schema/index.js';
import { emailsSinceMonth } from '../email-usage/email-usage.repo.js';
import {
  healthCase,
  healthIs,
  lastUsedAt,
  lastUsedColumn,
} from '../platform-common/organization-health-sql.js';
import { statusIs, type StatusDay } from '../platform-common/subscription-status-sql.js';

type ListQuery = z.output<typeof organizationListQuerySchema>;

export type OrganizationRow = Pick<
  typeof companies.$inferSelect,
  | 'id'
  | 'name'
  | 'gstin'
  | 'address'
  | 'city'
  | 'stateCode'
  | 'pincode'
  | 'phone'
  | 'email'
  | 'createdAt'
>;

export async function findOrganization(db: Db, id: string): Promise<OrganizationRow | undefined> {
  const [row] = await db
    .select({
      id: companies.id,
      name: companies.name,
      gstin: companies.gstin,
      address: companies.address,
      city: companies.city,
      stateCode: companies.stateCode,
      pincode: companies.pincode,
      phone: companies.phone,
      email: companies.email,
      createdAt: companies.createdAt,
    })
    .from(companies)
    .where(eq(companies.id, id));
  return row;
}

/** Users of the organization in the row: active (taking a seat) and all. */
const activeUsers = sql<number>`(select count(*)::int from ${user} where ${user.companyId} = ${companies.id} and ${user.isActive})`;
const totalUsers = sql<number>`(select count(*)::int from ${user} where ${user.companyId} = ${companies.id})`;

function listWhere(query: ListQuery, day: StatusDay, now: Date): SQL | undefined {
  const search = searchCondition(
    [companies.name, companies.gstin, companies.email, companies.phone],
    query.q,
  );
  const status = query.status === undefined ? undefined : statusIs(query.status, day);
  const health = query.health === undefined ? undefined : healthIs(query.health, day, now);
  return and(search, status, health);
}

function listOrder(query: ListQuery): SQL[] {
  const direction = query.dir === 'desc' ? desc : asc;
  switch (query.sort) {
    case 'name':
      return [direction(sql`lower(${companies.name})`), direction(companies.id)];
    case 'createdAt':
      return [direction(companies.createdAt), direction(companies.id)];
    case 'paidUntil':
      return [direction(companySubscriptions.paidUntil), direction(companies.id)];
    case 'trialEndsOn':
      return [direction(companySubscriptions.trialEndsOn), direction(companies.id)];
    case 'lastUsedAt':
      // Never used counts as the oldest.
      return [
        direction(sql`coalesce(${lastUsedAt}, '-infinity'::timestamptz)`),
        direction(companies.id),
      ];
    case undefined:
      // Newest sign-up first by default.
      return [desc(companies.createdAt), desc(companies.id)];
  }
}

export interface OrganizationListDbRow {
  id: string;
  name: string;
  createdAt: Date;
  facts: typeof companySubscriptions.$inferSelect;
  activeUsers: number;
  totalUsers: number;
  emailsThisMonth: number;
  health: OrganizationHealth | null;
  lastUsedAt: Date | null;
}

/** One page of organizations with their subscription row, user counts and emails of `month`. */
export async function listOrganizations(
  db: Db,
  query: ListQuery,
  day: StatusDay,
  month: string,
  now: Date,
): Promise<{ rows: OrganizationListDbRow[]; total: number }> {
  const where = listWhere(query, day, now);
  const rows = await db
    .select({
      id: companies.id,
      name: companies.name,
      createdAt: companies.createdAt,
      facts: companySubscriptions,
      activeUsers,
      totalUsers,
      emailsThisMonth: emailsSinceMonth(month),
      health: healthCase(day, now),
      lastUsedAt: lastUsedColumn,
    })
    .from(companies)
    .innerJoin(companySubscriptions, eq(companySubscriptions.companyId, companies.id))
    .where(where)
    .orderBy(...listOrder(query))
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize);
  const [counted] = await db
    .select({ n: count() })
    .from(companies)
    .innerJoin(companySubscriptions, eq(companySubscriptions.companyId, companies.id))
    .where(where);
  return { rows, total: counted?.n ?? 0 };
}
