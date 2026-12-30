/**
 * Organization users' sessions as the platform sees them, on the API's own connection: `session`
 * and `user` have no RLS, so every query names its organization(s) itself. Never the token.
 */
import { ONLINE_WINDOW_MINUTES } from '@erp/shared';
import { and, asc, countDistinct, desc, eq, gt, inArray, type SQL } from 'drizzle-orm';
import type { Db } from '../../../db/client.js';
import { session, user } from '../../../db/schema/index.js';

/** A session seen after this instant is online. */
export function onlineSince(now: Date): Date {
  return new Date(now.getTime() - ONLINE_WINDOW_MINUTES * 60_000);
}

function isOnline(now: Date): SQL | undefined {
  return and(gt(session.expiresAt, now), gt(session.lastSeenAt, onlineSince(now)));
}

/** Users online now over every organization, and how many organizations they belong to. */
export async function countOnline(
  db: Db,
  now: Date,
): Promise<{ users: number; organizations: number }> {
  const [row] = await db
    .select({ users: countDistinct(user.id), organizations: countDistinct(user.companyId) })
    .from(session)
    .innerJoin(user, eq(user.id, session.userId))
    .where(isOnline(now));
  return { users: row?.users ?? 0, organizations: row?.organizations ?? 0 };
}

/** Users online now per organization; an organization with none is absent. */
export async function onlineByOrganization(
  db: Db,
  companyIds: readonly string[],
  now: Date,
): Promise<Map<string, number>> {
  if (companyIds.length === 0) return new Map();
  const rows = await db
    .select({ companyId: user.companyId, users: countDistinct(user.id) })
    .from(session)
    .innerJoin(user, eq(user.id, session.userId))
    .where(and(inArray(user.companyId, [...companyIds]), isOnline(now)))
    .groupBy(user.companyId);
  return new Map(rows.map((row) => [row.companyId, row.users]));
}

/** Every session of the organization that has not expired, last active first. */
export function findOrganizationSessions(db: Db, companyId: string, now: Date) {
  return db
    .select({
      id: session.id,
      userId: user.id,
      name: user.name,
      email: user.email,
      ip: session.ipAddress,
      userAgent: session.userAgent,
      loggedInAt: session.createdAt,
      lastSeenAt: session.lastSeenAt,
    })
    .from(session)
    .innerJoin(user, eq(user.id, session.userId))
    .where(and(eq(user.companyId, companyId), gt(session.expiresAt, now)))
    .orderBy(desc(session.lastSeenAt), asc(session.id));
}
