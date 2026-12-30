/**
 * When a session was last used (`session.last_seen_at`): the Cipherverse panel counts who is online
 * from it. Called for every signed-in request, but a session is written at most once a minute, so
 * browsing costs one indexed lookup and rarely a write.
 */
import { and, eq, lt } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import { session } from '../../db/schema/index.js';

const WRITE_EVERY_MS = 60_000;

export async function touchSession(db: Db, sessionId: string, now: Date): Promise<void> {
  await db
    .update(session)
    // `updated_at` stays: it belongs to Better Auth's own changes of the session.
    .set({ lastSeenAt: now, updatedAt: session.updatedAt })
    .where(
      and(
        eq(session.id, sessionId),
        lt(session.lastSeenAt, new Date(now.getTime() - WRITE_EVERY_MS)),
      ),
    );
}
