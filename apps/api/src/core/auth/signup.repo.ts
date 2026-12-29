/**
 * Queries of `signup_requests`. A sign-up belongs to no company yet and the tenant role has no
 * rights on the table, so every call runs on the API's own connection (`app.db` or a transaction
 * that has not entered a tenant).
 */
import { OTP_MAX_ATTEMPTS } from '@erp/shared';
import { and, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import type { Db, Tx } from '../../db/client.js';
import { signupRequests, type SignupRequestRow } from '../../db/schema/index.js';

type Queryable = Db | Tx;

export type NewSignupRequest = Pick<
  typeof signupRequests.$inferInsert,
  | 'tokenHash'
  | 'name'
  | 'email'
  | 'mobile'
  | 'passwordHash'
  | 'otpHash'
  | 'otpExpiresAt'
  | 'otpSentAt'
  | 'expiresAt'
>;

/** Queues the OTP sends of one address until the transaction ends, so the hourly count is exact. */
export async function lockSignupEmail(tx: Tx, email: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`signup-email:${email}`}, 0))`,
  );
}

/**
 * OTP emails of one address over all its sign-ups that sent one after `since`, and when the oldest
 * of those last sent. A sign-up counts with all its sends, so the count is never too low.
 */
export async function countOtpEmails(
  tx: Tx,
  email: string,
  since: Date,
): Promise<{ sent: number; oldestSentAt: Date | null }> {
  const rows = await tx
    .select({ sends: signupRequests.otpSendCount, sentAt: signupRequests.otpSentAt })
    .from(signupRequests)
    .where(and(eq(signupRequests.email, email), gt(signupRequests.otpSentAt, since)))
    .orderBy(signupRequests.otpSentAt);
  return {
    sent: rows.reduce((total, row) => total + row.sends, 0),
    oldestSentAt: rows[0]?.sentAt ?? null,
  };
}

export async function insertSignupRequest(tx: Queryable, input: NewSignupRequest): Promise<string> {
  const [row] = await tx.insert(signupRequests).values(input).returning({ id: signupRequests.id });
  if (!row) throw new Error('Sign-up insert returned no row');
  return row.id;
}

export async function deleteSignupRequest(db: Queryable, id: string): Promise<void> {
  await db.delete(signupRequests).where(eq(signupRequests.id, id));
}

/** `forUpdate` locks the row until the transaction ends (resend, complete). */
export async function findSignupRequest(
  db: Queryable,
  tokenHash: string,
  options: { forUpdate?: boolean } = {},
): Promise<SignupRequestRow | null> {
  const query = db.select().from(signupRequests).where(eq(signupRequests.tokenHash, tokenHash));
  const [row] = options.forUpdate === true ? await query.for('update') : await query;
  return row ?? null;
}

/** Puts a new OTP on the row: the old one stops working and the wrong tries start again at 0. */
export async function replaceOtp(
  tx: Tx,
  id: string,
  next: { otpHash: string; otpExpiresAt: Date; otpSentAt: Date },
): Promise<void> {
  await tx
    .update(signupRequests)
    .set({ ...next, otpAttempts: 0, otpSendCount: sql`${signupRequests.otpSendCount} + 1` })
    .where(eq(signupRequests.id, id));
}

/**
 * Gives back a send whose email failed, unless a newer OTP has replaced it meanwhile: the previous
 * OTP works again. Tries made in between are added to its own, so a failed resend never hands out
 * new guesses.
 */
export async function undoOtpSend(
  db: Db,
  id: string,
  failedOtpHash: string,
  previous: Pick<SignupRequestRow, 'otpHash' | 'otpExpiresAt' | 'otpSentAt' | 'otpAttempts'>,
): Promise<void> {
  await db
    .update(signupRequests)
    .set({
      otpHash: previous.otpHash,
      otpExpiresAt: previous.otpExpiresAt,
      otpSentAt: previous.otpSentAt,
      otpAttempts: sql`${signupRequests.otpAttempts} + ${previous.otpAttempts}`,
      otpSendCount: sql`${signupRequests.otpSendCount} - 1`,
    })
    .where(and(eq(signupRequests.id, id), eq(signupRequests.otpHash, failedOtpHash)));
}

/**
 * Counts one try and returns the OTP hash to compare with; null when no try is allowed (unknown,
 * verified, expired or used up). One UPDATE, so the row lock queues parallel guesses and each sees
 * the count left by the one before: they can never get more than `OTP_MAX_ATTEMPTS` together.
 */
export async function takeOtpAttempt(
  db: Db,
  tokenHash: string,
  now: Date,
): Promise<{ id: string; otpHash: string } | null> {
  const [row] = await db
    .update(signupRequests)
    .set({ otpAttempts: sql`${signupRequests.otpAttempts} + 1` })
    .where(
      and(
        eq(signupRequests.tokenHash, tokenHash),
        isNull(signupRequests.verifiedAt),
        isNull(signupRequests.completedAt),
        gt(signupRequests.expiresAt, now),
        gt(signupRequests.otpExpiresAt, now),
        lt(signupRequests.otpAttempts, OTP_MAX_ATTEMPTS),
      ),
    )
    .returning({ id: signupRequests.id, otpHash: signupRequests.otpHash });
  return row ?? null;
}

/** Marks the email verified; false when a resend replaced the OTP since it was compared. */
export async function markSignupVerified(
  db: Db,
  id: string,
  otpHash: string,
  now: Date,
): Promise<boolean> {
  const rows = await db
    .update(signupRequests)
    .set({ verifiedAt: now })
    .where(
      and(
        eq(signupRequests.id, id),
        eq(signupRequests.otpHash, otpHash),
        isNull(signupRequests.verifiedAt),
      ),
    )
    .returning({ id: signupRequests.id });
  return rows.length > 0;
}

/** Uses the sign-up up. Its hashes have done their job (the user has the password), so they go. */
export async function markSignupCompleted(tx: Tx, id: string, now: Date): Promise<void> {
  await tx
    .update(signupRequests)
    .set({ completedAt: now, passwordHash: '', otpHash: '' })
    .where(eq(signupRequests.id, id));
}
