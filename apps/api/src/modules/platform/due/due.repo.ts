/**
 * The due list (whom to follow up), paged: see due-window.ts for who is on it. Owner connection:
 * `companies` and `company_subscriptions` only; last logins come from the tenant read
 * (platform-common/last-login.ts).
 */
import { and, asc, count, desc, eq, sql, type SQL } from 'drizzle-orm';
import type { platformDueListQuerySchema } from '@erp/shared';
import type { z } from 'zod';
import { searchCondition } from '../../../core/list/list-page.js';
import type { Db } from '../../../db/client.js';
import { companies, companySubscriptions } from '../../../db/schema/index.js';
import type { StatusDay } from '../platform-common/subscription-status-sql.js';
import { dueCondition, dueOnSql } from './due-window.js';

type DueQuery = z.output<typeof platformDueListQuerySchema>;

export interface DueDbRow {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  facts: typeof companySubscriptions.$inferSelect;
}

function dueOrder(query: DueQuery, day: StatusDay): SQL[] {
  const direction = query.dir === 'desc' ? desc : asc;
  if (query.sort === 'name') {
    return [direction(sql`lower(${companies.name})`), direction(companies.id)];
  }
  // Default and `dueOn`: the soonest first (ascending unless asked otherwise).
  const dueDirection = query.sort === undefined ? asc : direction;
  return [dueDirection(dueOnSql(day)), dueDirection(companies.id)];
}

export async function listDue(
  db: Db,
  query: DueQuery,
  day: StatusDay,
): Promise<{ rows: DueDbRow[]; total: number }> {
  const where = and(dueCondition(day, query.status), searchCondition([companies.name], query.q));
  const rows = await db
    .select({
      id: companies.id,
      name: companies.name,
      phone: companies.phone,
      email: companies.email,
      facts: companySubscriptions,
    })
    .from(companies)
    .innerJoin(companySubscriptions, eq(companySubscriptions.companyId, companies.id))
    .where(where)
    .orderBy(...dueOrder(query, day))
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize);
  const [counted] = await db
    .select({ n: count() })
    .from(companies)
    .innerJoin(companySubscriptions, eq(companySubscriptions.companyId, companies.id))
    .where(where);
  return { rows, total: counted?.n ?? 0 };
}
