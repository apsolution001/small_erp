/**
 * Queries of `password_reset_requests`. The tenant role has no rights on the table, so every call
 * runs on the API's own connection (`app.db` or a transaction that has not entered a tenant).
 */
import { OTP_MAX_ATTEMPTS } from '@erp/shared';
import { and, eq, gt, isNotNull, isNull, lt, ne, sql } from 'drizzle-orm';
import type { Db, Tx } from '../../db/client.js';
import { passwordResetRequests, type PasswordResetRequestRow } from '../../db/schema/index.js';

type Queryable = Db | Tx;

export type NewPasswordReset = Pick<
  typeof passwordResetRequests.$inferInsert,
  'tokenHash' | 'email' | 'userId' | 'otpHash' | 'otpExpiresAt' | 'otpSentAt' | 'expiresAt'
>;

/** Queues the sends of one address until the transaction ends, so the hourly count is exact. */
export async function lockResetEmail(tx: Tx, email: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`password-reset-email:${email}`}, 0))`,
  );
}

/** Codes asked for one address in resets that sent one after `since`, sent or not (no account). */
export async function countResetEmails(
  tx: Tx,
  email: string,
  since: Date,
): Promise<{ sent: number; oldestSentAt: Date | null }> {
  const rows = await tx
    .select({
      sends: passwordResetRequests.otpSendCount,
      sentAt: passwordResetRequests.otpSentAt,
    })
    .from(passwordResetRequests)
    .where(and(eq(passwordResetRequests.email, email), gt(passwordResetRequests.otpSentAt, since)))
    .orderBy(passwordResetRequests.otpSentAt);
  return {
    sent: rows.reduce((total, row) => total + row.sends, 0),
    oldestSentAt: rows[0]?.sentAt ?? null,
  };
}

export async function insertPasswordReset(tx: Tx, input: NewPasswordReset): Promise<void> {
  await tx.insert(passwordResetRequests).values(input);
}

/** `forUpdate` locks the row until the transaction ends (resend, complete). */
export async function findPasswordReset(
  db: Queryable,
  tokenHash: string,
  options: { forUpdate?: boolean } = {},
): Promise<PasswordResetRequestRow | null> {
  const query = db
    .select()
    .from(passwordResetRequests)
    .where(eq(passwordResetRequests.tokenHash, tokenHash));
  const [row] = options.forUpdate === true ? await query.for('update') : await query;
  return row ?? null;
}

/** Puts a new OTP on the row: the old one stops working and the wrong tries start again at 0. */
export async function replaceResetOtp(
  tx: Tx,
  id: string,
  next: { otpHash: string; otpExpiresAt: Date; otpSentAt: Date },
): Promise<void> {
  await tx
    .update(passwordResetRequests)
    .set({ ...next, otpAttempts: 0, otpSendCount: sql`${passwordResetRequests.otpSendCount} + 1` })
    .where(eq(passwordResetRequests.id, id));
}

/**
 * Counts one try and returns the row to compare with; null when no try is allowed (unknown,
 * verified, expired or used up). One UPDATE, so parallel guesses never get more than
 * `OTP_MAX_ATTEMPTS` together (as `takeOtpAttempt` in signup.repo.ts).
 */
export async function takeResetAttempt(
  db: Db,
  tokenHash: string,
  now: Date,
): Promise<Pick<PasswordResetRequestRow, 'id' | 'otpHash'> | null> {
  const [row] = await db
    .update(passwordResetRequests)
    .set({ otpAttempts: sql`${passwordResetRequests.otpAttempts} + 1` })
    .where(
      and(
        eq(passwordResetRequests.tokenHash, tokenHash),
        isNull(passwordResetRequests.verifiedAt),
        isNull(passwordResetRequests.completedAt),
        gt(passwordResetRequests.expiresAt, now),
        gt(passwordResetRequests.otpExpiresAt, now),
        lt(passwordResetRequests.otpAttempts, OTP_MAX_ATTEMPTS),
      ),
    )
    .returning({ id: passwordResetRequests.id, otpHash: passwordResetRequests.otpHash });
  return row ?? null;
}

/** False when a resend replaced the OTP since it was compared, or no code was ever sent. */
export async function markResetVerified(
  db: Db,
  id: string,
  otpHash: string,
  now: Date,
): Promise<boolean> {
  const rows = await db
    .update(passwordResetRequests)
    .set({ verifiedAt: now })
    .where(
      and(
        eq(passwordResetRequests.id, id),
        eq(passwordResetRequests.otpHash, otpHash),
        isNotNull(passwordResetRequests.userId),
        isNull(passwordResetRequests.verifiedAt),
      ),
    )
    .returning({ id: passwordResetRequests.id });
  return rows.length > 0;
}

/** Uses the reset up, and ends the email's other open resets (they still count as sends). */
export async function markResetCompleted(
  tx: Tx,
  row: Pick<PasswordResetRequestRow, 'id' | 'email'>,
  now: Date,
): Promise<void> {
  await tx
    .update(passwordResetRequests)
    .set({ completedAt: now, otpHash: '' })
    .where(eq(passwordResetRequests.id, row.id));
  await tx
    .update(passwordResetRequests)
    .set({ expiresAt: now })
    .where(
      and(
        eq(passwordResetRequests.email, row.email),
        ne(passwordResetRequests.id, row.id),
        gt(passwordResetRequests.expiresAt, now),
      ),
    );
}
