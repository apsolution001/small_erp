/**
 * Ending sessions in bulk, with their audit rows.
 *
 * One device at a time (owner rule 2026-12-09): when a user logs in, signs up or changes their
 * password, every OTHER session of that user ends at once — newest login wins. Each ended session
 * is recorded as `auth.session_replaced` with the old session's IP and browser and the new one's,
 * so the organization admin can be told later (no UI yet).
 *
 * "Newest wins" also holds for two logins at the same moment: a login only ends sessions OLDER
 * than its own (`(created_at, id)` order), so the later of two racing logins always survives and
 * they can never end each other.
 *
 * Admin actions (password reset, deactivate, "log out everywhere") end ALL sessions; the caller
 * records the count on its own audit row.
 */
import { and, eq, ne, sql } from 'drizzle-orm';
import type { Tx } from '../../db/client.js';
import { session } from '../../db/schema/index.js';
import { writeAudit, type AuditActor } from '../audit/audit.js';

export const SESSION_REPLACED_ACTION = 'auth.session_replaced';

interface EndedSession {
  id: string;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: Date;
}

const endedColumns = {
  id: session.id,
  ipAddress: session.ipAddress,
  userAgent: session.userAgent,
  createdAt: session.createdAt,
};

async function auditReplaced(
  tx: Tx,
  actor: AuditActor,
  ended: readonly EndedSession[],
  reason: 'login' | 'signup' | 'password_changed',
): Promise<void> {
  for (const old of ended) {
    await writeAudit(tx, actor, {
      action: SESSION_REPLACED_ACTION,
      entityType: 'session',
      entityId: old.id,
      changes: {
        reason,
        endedSession: {
          ip: old.ipAddress,
          userAgent: old.userAgent,
          startedAt: old.createdAt.toISOString(),
        },
        newSession: { ip: actor.client.ip, userAgent: actor.client.userAgent },
      },
    });
  }
}

/**
 * After a login or sign-up created `newSessionId`: ends every session of the user that is older
 * than it, and audits each one. `tx` must be bound to the user's company. Returns the count.
 */
export async function replaceOlderSessions(
  tx: Tx,
  actor: AuditActor & { userId: string },
  newSessionId: string,
  reason: 'login' | 'signup',
): Promise<number> {
  const ended = await tx
    .delete(session)
    .where(
      and(
        eq(session.userId, actor.userId),
        ne(session.id, newSessionId),
        sql`(${session.createdAt}, ${session.id}) < (select s.created_at, s.id from "session" s where s.id = ${newSessionId})`,
      ),
    )
    .returning(endedColumns);
  await auditReplaced(tx, actor, ended, reason);
  return ended.length;
}

/** After a password change: ends every session of the user except `keepSessionId`, audited. */
export async function replaceOtherSessions(
  tx: Tx,
  actor: AuditActor & { userId: string },
  keepSessionId: string,
): Promise<number> {
  const ended = await tx
    .delete(session)
    .where(and(eq(session.userId, actor.userId), ne(session.id, keepSessionId)))
    .returning(endedColumns);
  await auditReplaced(tx, actor, ended, 'password_changed');
  return ended.length;
}

/** Ends every session of `userId` (admin reset, deactivation, log out everywhere). */
export async function endAllSessions(tx: Tx, userId: string): Promise<number> {
  const ended = await tx
    .delete(session)
    .where(eq(session.userId, userId))
    .returning({ id: session.id });
  return ended.length;
}
