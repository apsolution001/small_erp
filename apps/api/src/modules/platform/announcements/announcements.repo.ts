/**
 * Announcement queries for the master admin, on the API's own connection or a platform
 * transaction (never `withTenant`: `announcements` and `announcement_organizations` are platform
 * tables the tenant role has no rights on).
 *
 * Status (scheduled / active / ended) is never stored: it is worked out from the dates at the
 * request's instant (`now`), in SQL for the filter and with the shared `announcementStatus` for
 * the answer, so both always agree.
 */
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import type { z } from 'zod';
import { searchCondition } from '../../../core/list/list-page.js';
import type { Db, Tx } from '../../../db/client.js';
import { companies } from '../../../db/schema/index.js';
import { announcementOrganizations, announcements } from '../../../db/schema/announcements.js';
import {
  announcementStatus,
  type AnnouncementStatus,
  type platformAnnouncementListQuerySchema,
  type PlatformAnnouncementRow,
} from '@erp/shared';

type Queryable = Db | Tx;
type ListQuery = z.output<typeof platformAnnouncementListQuerySchema>;

export type AnnouncementRecord = typeof announcements.$inferSelect;

/** The stored row + how many organizations it targets → the contract row. */
export function toAnnouncementRow(
  row: AnnouncementRecord,
  organizationCount: number,
  now: Date,
): PlatformAnnouncementRow {
  return {
    id: row.id,
    title: row.title,
    message: row.message,
    type: row.type,
    audience: row.audience,
    organizationCount,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt === null ? null : row.endsAt.toISOString(),
    status: announcementStatus(row, now),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** SQL twin of the shared `announcementStatus`. */
export function statusCondition(status: AnnouncementStatus, now: Date): SQL | undefined {
  const a = announcements;
  switch (status) {
    case 'SCHEDULED':
      return gt(a.startsAt, now);
    case 'ACTIVE':
      return and(lte(a.startsAt, now), or(isNull(a.endsAt), gt(a.endsAt, now)));
    case 'ENDED':
      return lte(a.endsAt, now);
  }
}

const organizationCount = sql<number>`(
  select count(*)::int from ${announcementOrganizations}
  where ${announcementOrganizations.announcementId} = ${announcements.id}
)`;

function listOrder(query: ListQuery): SQL[] {
  const a = announcements;
  const direction = query.dir === 'desc' ? desc : asc;
  switch (query.sort) {
    case 'title':
      return [direction(a.title), desc(a.startsAt), desc(a.id)];
    case 'createdAt':
      return [direction(a.createdAt), direction(a.id)];
    case 'startsAt':
      return [direction(a.startsAt), direction(a.createdAt), direction(a.id)];
    case undefined:
      // Latest start first by default.
      return [desc(a.startsAt), desc(a.createdAt), desc(a.id)];
  }
}

/** One page of announcements (every audience). */
export async function listAnnouncements(
  db: Db,
  query: ListQuery,
  now: Date,
): Promise<{ items: PlatformAnnouncementRow[]; total: number }> {
  const where = and(
    searchCondition([announcements.title], query.q),
    query.type === undefined ? undefined : eq(announcements.type, query.type),
    query.status === undefined ? undefined : statusCondition(query.status, now),
  );
  const rows = await db
    .select({ announcement: announcements, organizationCount })
    .from(announcements)
    .where(where)
    .orderBy(...listOrder(query))
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize);
  const [counted] = await db.select({ n: count() }).from(announcements).where(where);
  return {
    items: rows.map((row) => toAnnouncementRow(row.announcement, row.organizationCount, now)),
    total: counted?.n ?? 0,
  };
}

/** One announcement; `forUpdate` locks it for the rest of the transaction. */
export async function findAnnouncement(
  q: Queryable,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<AnnouncementRecord | undefined> {
  const base = q.select().from(announcements).where(eq(announcements.id, id));
  const [row] = options.forUpdate === true ? await base.for('update') : await base;
  return row;
}

/** The chosen organizations of an announcement, by name. */
export function findTargetOrganizations(
  q: Queryable,
  announcementId: string,
): Promise<{ id: string; name: string }[]> {
  return q
    .select({ id: companies.id, name: companies.name })
    .from(announcementOrganizations)
    .innerJoin(companies, eq(companies.id, announcementOrganizations.companyId))
    .where(eq(announcementOrganizations.announcementId, announcementId))
    .orderBy(asc(companies.name), asc(companies.id));
}

/** Which of `ids` are organizations (companies is global: no tenant). */
export async function existingOrganizationIds(
  q: Queryable,
  ids: readonly string[],
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await q
    .select({ id: companies.id })
    .from(companies)
    .where(inArray(companies.id, [...ids]));
  return new Set(rows.map((row) => row.id));
}

export type AnnouncementWrite = Pick<
  typeof announcements.$inferInsert,
  'title' | 'message' | 'type' | 'audience' | 'startsAt' | 'endsAt'
>;

export async function insertAnnouncement(
  tx: Tx,
  values: AnnouncementWrite & { createdBy: string },
): Promise<AnnouncementRecord> {
  const [row] = await tx
    .insert(announcements)
    .values({ ...values, updatedBy: values.createdBy })
    .returning();
  if (!row) throw new Error('Inserting an announcement returned no row');
  return row;
}

export async function updateAnnouncement(
  tx: Tx,
  id: string,
  values: Partial<AnnouncementWrite> & { updatedBy: string },
): Promise<AnnouncementRecord> {
  const [row] = await tx
    .update(announcements)
    .set(values)
    .where(eq(announcements.id, id))
    .returning();
  // Called only under the row lock taken by `findAnnouncement(…, { forUpdate: true })`.
  if (!row) throw new Error(`Announcement ${id} vanished under its row lock`);
  return row;
}

/**
 * Removes an announcement and its chosen organizations. Called only under the row lock, for a
 * SCHEDULED one (never shown, so no user can have closed it; the dismissals foreign key cascades
 * anyway, so the delete can never fail on one).
 */
export async function deleteAnnouncement(tx: Tx, id: string): Promise<void> {
  await tx
    .delete(announcementOrganizations)
    .where(eq(announcementOrganizations.announcementId, id));
  const deleted = await tx
    .delete(announcements)
    .where(eq(announcements.id, id))
    .returning({ id: announcements.id });
  if (deleted.length !== 1) throw new Error(`Announcement ${id} vanished under its row lock`);
}

/** Makes the chosen organizations exactly `companyIds` (none for ALL). */
export async function replaceTargets(
  tx: Tx,
  announcementId: string,
  companyIds: readonly string[],
): Promise<void> {
  await tx
    .delete(announcementOrganizations)
    .where(eq(announcementOrganizations.announcementId, announcementId));
  if (companyIds.length === 0) return;
  await tx
    .insert(announcementOrganizations)
    .values(companyIds.map((companyId) => ({ announcementId, companyId })));
}
