/**
 * Counting `email_usage` for the platform, on the API's own connection (its Row-Level Security is
 * not forced; see db/schema/email-usage.ts). Every query names the organization. Months are India
 * months.
 */
import { ORGANIZATION_EMAIL_KINDS, type OrganizationEmailKind } from '@erp/shared';
import { and, count, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import type { Db } from '../../../db/client.js';
import { companies, emailUsage, user } from '../../../db/schema/index.js';

const OWN_KINDS = Object.keys(ORGANIZATION_EMAIL_KINDS) as OrganizationEmailKind[];

/** The first moment of an India month (`2026-12`). */
export function monthStart(month: string): Date {
  return new Date(`${month}-01T00:00:00+05:30`);
}

/** `month` moved by `by` months. */
export function addMonths(month: string, by: number): string {
  const [year = 0, number = 1] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number - 1 + by, 1)).toISOString().slice(0, 7);
}

export interface SenderCountRow {
  userId: string | null;
  name: string | null;
  kind: string;
  count: number;
}

/** The organization's own emails of one month, per sender and kind. */
export function countBySender(db: Db, companyId: string, month: string): Promise<SenderCountRow[]> {
  return db
    .select({
      userId: emailUsage.userId,
      name: user.name,
      kind: emailUsage.kind,
      count: count(),
    })
    .from(emailUsage)
    .leftJoin(user, and(eq(user.id, emailUsage.userId), eq(user.companyId, emailUsage.companyId)))
    .where(
      and(
        eq(emailUsage.companyId, companyId),
        gte(emailUsage.sentAt, monthStart(month)),
        lt(emailUsage.sentAt, monthStart(addMonths(month, 1))),
        inArray(emailUsage.kind, OWN_KINDS),
      ),
    )
    .groupBy(emailUsage.userId, user.name, emailUsage.kind);
}

export interface MonthCountRow {
  month: string;
  organization: number;
  cipherverse: number;
}

/** Counts per month from `fromMonth` on; months without emails are left out. */
export function countByMonth(
  db: Db,
  companyId: string,
  fromMonth: string,
): Promise<MonthCountRow[]> {
  const month = sql<string>`to_char(${emailUsage.sentAt} at time zone 'Asia/Kolkata', 'YYYY-MM')`;
  const own = inArray(emailUsage.kind, OWN_KINDS);
  return db
    .select({
      month,
      organization: sql<number>`(count(*) filter (where ${own}))::int`,
      cipherverse: sql<number>`(count(*) filter (where not ${own}))::int`,
    })
    .from(emailUsage)
    .where(and(eq(emailUsage.companyId, companyId), gte(emailUsage.sentAt, monthStart(fromMonth))))
    .groupBy(sql`1`);
}

/** Column of a `companies` query: the organization's own emails since the start of `month`. */
export function emailsSinceMonth(month: string) {
  const own = inArray(emailUsage.kind, OWN_KINDS);
  const since = monthStart(month).toISOString();
  return sql<number>`(select count(*)::int from ${emailUsage} where ${emailUsage.companyId} = ${companies.id} and ${emailUsage.sentAt} >= ${since}::timestamptz and ${own})`;
}
