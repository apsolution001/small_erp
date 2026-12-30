/**
 * Drizzle queries of the platform login: platform users and their sessions. Platform tables have
 * no RLS and the tenant role has no rights on them: these run on the API's own connection or a
 * plain `db.transaction` (never `withTenant`).
 */
import { and, eq, gt, lte, ne } from 'drizzle-orm';
import type { Db, Tx } from '../../db/client.js';
import { platformSessions, platformUsers } from '../../db/schema/index.js';
import type { PlatformAuthContext, PlatformUserSummary } from './platform-auth-context.js';

type Queryable = Db | Tx;

/** Postgres unique index behind "this email already is a platform user". */
export const PLATFORM_USER_EMAIL_UNIQUE = 'platform_users_email_uq';

export interface PlatformLoginCandidate extends PlatformUserSummary {
  passwordHash: string;
  isActive: boolean;
}

const summaryColumns = {
  id: platformUsers.id,
  name: platformUsers.name,
  email: platformUsers.email,
  mustChangePassword: platformUsers.mustChangePassword,
};

export async function findPlatformUserByEmail(
  q: Queryable,
  email: string,
): Promise<PlatformLoginCandidate | null> {
  const [row] = await q
    .select({
      ...summaryColumns,
      passwordHash: platformUsers.passwordHash,
      isActive: platformUsers.isActive,
    })
    .from(platformUsers)
    .where(eq(platformUsers.email, email));
  return row ?? null;
}

export async function findPlatformPasswordHash(q: Queryable, id: string): Promise<string | null> {
  const [row] = await q
    .select({ passwordHash: platformUsers.passwordHash })
    .from(platformUsers)
    .where(eq(platformUsers.id, id));
  return row?.passwordHash ?? null;
}

export async function findPlatformUserSummary(
  q: Queryable,
  id: string,
): Promise<PlatformUserSummary | null> {
  const [row] = await q.select(summaryColumns).from(platformUsers).where(eq(platformUsers.id, id));
  return row ?? null;
}

export async function insertPlatformUser(
  tx: Tx,
  values: { name: string; email: string; passwordHash: string },
): Promise<string> {
  const [row] = await tx
    .insert(platformUsers)
    .values({ ...values, mustChangePassword: true })
    .returning({ id: platformUsers.id });
  if (!row) throw new Error('Platform user insert returned no row');
  return row.id;
}

export async function setPlatformPassword(
  tx: Tx,
  id: string,
  passwordHash: string,
  mustChangePassword: boolean,
): Promise<void> {
  await tx
    .update(platformUsers)
    .set({ passwordHash, mustChangePassword })
    .where(eq(platformUsers.id, id));
}

export async function setPlatformLastLogin(tx: Tx, id: string, at: Date): Promise<void> {
  await tx.update(platformUsers).set({ lastLoginAt: at }).where(eq(platformUsers.id, id));
}

/**
 * The live session behind `tokenHash` with its ACTIVE user, or null (unknown, expired, or the user
 * was switched off).
 */
export async function findLivePlatformSession(
  q: Queryable,
  tokenHash: string,
  now: Date,
): Promise<PlatformAuthContext | null> {
  const [row] = await q
    .select({
      sessionId: platformSessions.id,
      expiresAt: platformSessions.expiresAt,
      user: summaryColumns,
    })
    .from(platformSessions)
    .innerJoin(platformUsers, eq(platformUsers.id, platformSessions.platformUserId))
    .where(
      and(
        eq(platformSessions.tokenHash, tokenHash),
        gt(platformSessions.expiresAt, now),
        eq(platformUsers.isActive, true),
      ),
    );
  return row ?? null;
}

export async function insertPlatformSession(
  tx: Tx,
  values: {
    platformUserId: string;
    tokenHash: string;
    expiresAt: Date;
    ipAddress: string;
    userAgent: string;
  },
): Promise<string> {
  const [row] = await tx
    .insert(platformSessions)
    .values(values)
    .returning({ id: platformSessions.id });
  if (!row) throw new Error('Platform session insert returned no row');
  return row.id;
}

/** Ends the session behind `tokenHash`; returns its id and user, or null when there was none. */
export async function deletePlatformSessionByToken(
  tx: Tx,
  tokenHash: string,
): Promise<{ id: string; platformUserId: string } | null> {
  const [row] = await tx
    .delete(platformSessions)
    .where(eq(platformSessions.tokenHash, tokenHash))
    .returning({ id: platformSessions.id, platformUserId: platformSessions.platformUserId });
  return row ?? null;
}

/** Removes the user's expired sessions (housekeeping at login). */
export async function deleteExpiredPlatformSessions(
  tx: Tx,
  platformUserId: string,
  now: Date,
): Promise<void> {
  await tx
    .delete(platformSessions)
    .where(
      and(
        eq(platformSessions.platformUserId, platformUserId),
        lte(platformSessions.expiresAt, now),
      ),
    );
}

/** Ends every session of the user (switched off, password reset, logged out); returns how many. */
export async function deletePlatformSessions(tx: Tx, platformUserId: string): Promise<number> {
  const rows = await tx
    .delete(platformSessions)
    .where(eq(platformSessions.platformUserId, platformUserId))
    .returning({ id: platformSessions.id });
  return rows.length;
}

/** Ends every session of the user except `keepSessionId`; returns how many ended. */
export async function deleteOtherPlatformSessions(
  tx: Tx,
  platformUserId: string,
  keepSessionId: string,
): Promise<number> {
  const rows = await tx
    .delete(platformSessions)
    .where(
      and(
        eq(platformSessions.platformUserId, platformUserId),
        ne(platformSessions.id, keepSessionId),
      ),
    )
    .returning({ id: platformSessions.id });
  return rows.length;
}
