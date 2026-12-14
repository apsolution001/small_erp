/**
 * The current session row of a user. `session` is a global table (no RLS, like `user`), so the
 * query is always filtered by BOTH the session id and the user id from the signed-in request.
 */
import { and, eq } from 'drizzle-orm';
import type { Db } from '../../../db/client.js';
import { session } from '../../../db/schema/index.js';

export interface CurrentSession {
  createdAt: Date;
  userAgent: string | null;
  ipAddress: string | null;
}

export async function findCurrentSession(
  db: Db,
  userId: string,
  sessionId: string,
): Promise<CurrentSession | null> {
  const [row] = await db
    .select({
      createdAt: session.createdAt,
      userAgent: session.userAgent,
      ipAddress: session.ipAddress,
    })
    .from(session)
    .where(and(eq(session.id, sessionId), eq(session.userId, userId)))
    .limit(1);
  return row ?? null;
}
