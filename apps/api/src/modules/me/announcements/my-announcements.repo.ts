/**
 * Announcement reads for organization users (C1 banner, C2 What's new) and the user's own
 * dismissals.
 *
 * Two kinds of table, two kinds of access:
 * - `announcements` / `announcement_organizations` are PLATFORM tables: the tenant role has no
 *   rights on them, so they are read on the API's own connection (a `Db` or a transaction BEFORE
 *   it enters the tenant), ALWAYS filtered by the session's company through `visibleTo` (audience
 *   ALL, or this company among the chosen ones). Only the columns of `MyAnnouncement` are selected:
 *   the audience and the chosen organizations never leave this file.
 * - `announcement_dismissals` is a COMPANY table (FORCE RLS): read and written only through a
 *   `TenantTx`, and still filtered by `t.companyId` and the user.
 */
import type { MyAnnouncement } from '@erp/shared';
import {
  and,
  count,
  desc,
  eq,
  exists,
  gt,
  inArray,
  isNull,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import type { Db, Tx } from '../../../db/client.js';
import {
  announcementDismissals,
  announcementOrganizations,
  announcements,
} from '../../../db/schema/announcements.js';

type Queryable = Db | Tx;

/** Meant for `companyId`: every organization, or this one among the chosen ones. */
function visibleTo(q: Queryable, companyId: string): SQL {
  const target = q
    .select({ one: announcementOrganizations.announcementId })
    .from(announcementOrganizations)
    .where(
      and(
        eq(announcementOrganizations.announcementId, announcements.id),
        eq(announcementOrganizations.companyId, companyId),
      ),
    );
  // Always a condition (never `undefined`, which `and()` would silently drop: that would show
  // every organization's announcements).
  return sql`(${eq(announcements.audience, 'ALL')} or ${exists(target)})`;
}

const started = (now: Date) => lte(announcements.startsAt, now);
const notEnded = (now: Date) => or(isNull(announcements.endsAt), gt(announcements.endsAt, now));

const NEWEST_FIRST = [
  desc(announcements.startsAt),
  desc(announcements.createdAt),
  desc(announcements.id),
];

const MY_COLUMNS = {
  id: announcements.id,
  title: announcements.title,
  message: announcements.message,
  type: announcements.type,
  startsAt: announcements.startsAt,
  endsAt: announcements.endsAt,
};

interface MyRow {
  id: string;
  title: string;
  message: string;
  type: MyAnnouncement['type'];
  startsAt: Date;
  endsAt: Date | null;
}

export function toMyAnnouncement(row: MyRow): MyAnnouncement {
  return {
    id: row.id,
    title: row.title,
    message: row.message,
    type: row.type,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt === null ? null : row.endsAt.toISOString(),
  };
}

/** The company's ACTIVE announcements at `now`, newest start first, at most `limit`. */
export async function findActiveForCompany(
  q: Queryable,
  companyId: string,
  now: Date,
  limit: number,
): Promise<MyAnnouncement[]> {
  const rows = await q
    .select(MY_COLUMNS)
    .from(announcements)
    .where(and(started(now), notEnded(now), visibleTo(q, companyId)))
    .orderBy(...NEWEST_FIRST)
    .limit(limit);
  return rows.map(toMyAnnouncement);
}

/**
 * True when announcement `id` is meant for `companyId` and has started (active or ended). A
 * scheduled announcement or another organization's reads as "not found".
 */
export async function isStartedAndVisible(
  q: Queryable,
  companyId: string,
  id: string,
  now: Date,
): Promise<boolean> {
  const [row] = await q
    .select({ id: announcements.id })
    .from(announcements)
    .where(and(eq(announcements.id, id), started(now), visibleTo(q, companyId)));
  return row !== undefined;
}

/** What's new: the company's started UPDATE announcements (active or ended), newest first. */
export async function listWhatsNew(
  db: Db,
  companyId: string,
  now: Date,
  paging: { page: number; pageSize: number },
): Promise<{ items: MyAnnouncement[]; total: number }> {
  const where = and(eq(announcements.type, 'UPDATE'), started(now), visibleTo(db, companyId));
  const rows = await db
    .select(MY_COLUMNS)
    .from(announcements)
    .where(where)
    .orderBy(...NEWEST_FIRST)
    .limit(paging.pageSize)
    .offset((paging.page - 1) * paging.pageSize);
  const [counted] = await db.select({ n: count() }).from(announcements).where(where);
  return { items: rows.map(toMyAnnouncement), total: counted?.n ?? 0 };
}

/** Which of `announcementIds` this user has closed. */
export async function findDismissedIds(
  t: TenantTx,
  userId: string,
  announcementIds: readonly string[],
): Promise<Set<string>> {
  if (announcementIds.length === 0) return new Set();
  const rows = await t.tx
    .select({ id: announcementDismissals.announcementId })
    .from(announcementDismissals)
    .where(
      and(
        eq(announcementDismissals.companyId, t.companyId),
        eq(announcementDismissals.userId, userId),
        inArray(announcementDismissals.announcementId, [...announcementIds]),
      ),
    );
  return new Set(rows.map((row) => row.id));
}

/** Records that the user closed the announcement (a second close changes nothing). */
export async function insertDismissal(
  t: TenantTx,
  userId: string,
  announcementId: string,
): Promise<void> {
  await t.tx
    .insert(announcementDismissals)
    .values({ companyId: t.companyId, userId, announcementId })
    .onConflictDoNothing({
      target: [
        announcementDismissals.companyId,
        announcementDismissals.userId,
        announcementDismissals.announcementId,
      ],
    });
}
