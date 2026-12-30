/**
 * When a session and its user were last active: the Cipherverse panel counts who is online from
 * `session.last_seen_at`, and which organizations stopped using the app from `user.last_seen_at`
 * (a session row is deleted at logout and expiry, so it cannot tell that). Called for every
 * signed-in request, but written at most once a minute, so browsing costs one indexed lookup and
 * rarely a write. `updated_at` stays as it is: using the app is no change of the record.
 */
import { and, eq, lt } from 'drizzle-orm';
import type { Db, Tx } from '../../db/client.js';
import { session, user } from '../../db/schema/index.js';

const WRITE_EVERY_MS = 60_000;

/** The user used the app at `now` (also called when a login starts a session). */
export async function markUserSeen(db: Db | Tx, userId: string, now: Date): Promise<void> {
  await db
    .update(user)
    .set({ lastSeenAt: now, updatedAt: user.updatedAt })
    .where(eq(user.id, userId));
}

export async function touchSession(db: Db, sessionId: string, now: Date): Promise<void> {
  const [touched] = await db
    .update(session)
    .set({ lastSeenAt: now, updatedAt: session.updatedAt })
    .where(
      and(
        eq(session.id, sessionId),
        lt(session.lastSeenAt, new Date(now.getTime() - WRITE_EVERY_MS)),
      ),
    )
    .returning({ userId: session.userId });
  if (touched) await markUserSeen(db, touched.userId, now);
}
