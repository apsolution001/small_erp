/**
 * Forgotten password by email (contract: `packages/shared/src/auth/password-reset.ts`).
 *
 *   start     a `password_reset_requests` row + the code email
 *   resend    a new code on the same row (the old one dies)
 *   verify    the code proves the user owns the mailbox
 *   complete  the new password, all sessions ended and the audit row in ONE transaction
 *
 * Nobody may learn which emails have an account. So `start` and `resend` do the same work, count
 * the same limits and answer the same for every address, and the email is sent in the background:
 * neither the time it takes nor its failure shows. A failed email is logged; the user asks for a
 * new code.
 */
import {
  OTP_RESEND_SECONDS,
  PASSWORD_RESET_EMAILS_PER_HOUR,
  PASSWORD_RESET_VALID_MINUTES,
  type PasswordResetStarted,
} from '@erp/shared';
import type { Db, Tx } from '../../db/client.js';
import type { PasswordResetRequestRow } from '../../db/schema/index.js';
import { clientOf, writeAudit } from '../audit/audit.js';
import { loadSubscriptionState } from '../billing/company-subscription.js';
import { recordSentUserEmail } from '../email/email-usage.js';
import { EmailNotConfiguredError } from '../email/email.js';
import { AppError } from '../http/app-error.js';
import { enterTenant } from '../tenant/with-tenant.js';
import { findUserIdByEmail, setPassword } from './auth.repo.js';
import { hashPassword } from './password.js';
import { passwordResetOtpMessage } from './password-reset-email.js';
import {
  countResetEmails,
  findPasswordReset,
  insertPasswordReset,
  lockResetEmail,
  markResetCompleted,
  markResetVerified,
  replaceResetOtp,
  takeResetAttempt,
} from './password-reset.repo.js';
import { endAllSessions } from './sessions.js';
import {
  generateOtp,
  generateSignupToken,
  hashOtp,
  hashSignupToken,
  otpMatches,
} from './signup-otp.js';
import { otpExpiry, waitError, type SignupContext } from './signup.service.js';

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;

/** The public auth steps that email a code all need the same things. */
export type PasswordResetContext = SignupContext;

/** The user who may reset by email: active, in an organization that is not suspended. */
async function findResettableUser(
  db: Db | Tx,
  email: string,
  now: Date,
): Promise<{ id: string; companyId: string } | null> {
  const found = await findUserIdByEmail(db, email);
  if (!found?.isActive) return null;
  const { access } = await loadSubscriptionState(db, found.companyId, now);
  return access === 'none' ? null : { id: found.id, companyId: found.companyId };
}

/** Refuses another code for `email` this hour. The lock holds until `tx` ends. */
async function assertEmailAllowance(
  ctx: PasswordResetContext,
  tx: Tx,
  email: string,
  now: Date,
): Promise<void> {
  await lockResetEmail(tx, email);
  const since = new Date(now.getTime() - HOUR_MS);
  const { sent, oldestSentAt } = await countResetEmails(tx, email, since);
  if (sent < PASSWORD_RESET_EMAILS_PER_HOUR) return;
  const freeAt = (oldestSentAt ?? now).getTime() + HOUR_MS;
  throw waitError(
    ctx,
    freeAt - now.getTime(),
    'Too many codes were asked for this email. Try again in an hour.',
  );
}

/** Sends the code (and counts it) without making the answer wait for it. Never rejects. */
async function sendInBackground(
  ctx: PasswordResetContext,
  userId: string,
  to: string,
  otp: string,
): Promise<void> {
  try {
    await ctx.email.send(passwordResetOtpMessage(to, otp));
  } catch (error) {
    if (ctx.logsUnsentOtp && error instanceof EmailNotConfiguredError) {
      ctx.request.log.warn({ otp }, 'development: email is not set up, reset code logged');
      return;
    }
    ctx.request.log.error({ err: error }, 'password reset code could not be sent');
    return;
  }
  try {
    await recordSentUserEmail(ctx.db, { userId, kind: 'PASSWORD_RESET', sentAt: new Date() });
  } catch (error) {
    ctx.request.log.error({ err: error }, 'password reset email could not be counted');
  }
}

function started(token: string, email: string, otpExpiresAt: Date): PasswordResetStarted {
  return {
    token,
    email,
    otpExpiresAt: otpExpiresAt.toISOString(),
    resendAfterSeconds: OTP_RESEND_SECONDS,
  };
}

/** Step 1. The same answer for every email address. */
export async function startPasswordReset(
  ctx: PasswordResetContext,
  input: { email: string },
): Promise<PasswordResetStarted> {
  const { email } = input;
  const token = generateSignupToken();
  const otp = generateOtp();
  const now = new Date();
  const otpExpiresAt = otpExpiry(now);
  const found = await findResettableUser(ctx.db, email, now);
  await ctx.db.transaction(async (tx) => {
    await assertEmailAllowance(ctx, tx, email, now);
    await insertPasswordReset(tx, {
      tokenHash: hashSignupToken(token),
      email,
      userId: found?.id ?? null,
      otpHash: hashOtp(token, otp),
      otpExpiresAt,
      otpSentAt: now,
      expiresAt: new Date(now.getTime() + PASSWORD_RESET_VALID_MINUTES * MINUTE_MS),
    });
  });
  if (found) void sendInBackground(ctx, found.id, email, otp);
  return started(token, email, otpExpiresAt);
}

/** The reset if it can still be used, else 410 `password_reset_expired`. */
function assertOpen(row: PasswordResetRequestRow | null, now: Date): PasswordResetRequestRow {
  if (row?.completedAt) {
    throw new AppError(
      'password_reset_expired',
      'This password reset is already used. Log in with your new password.',
    );
  }
  if (!row || row.expiresAt <= now) throw new AppError('password_reset_expired');
  return row;
}

/** A new code for the same reset. The row lock makes two clicks send one email. */
export async function resendPasswordResetOtp(
  ctx: PasswordResetContext,
  input: { token: string },
): Promise<PasswordResetStarted> {
  const { token } = input;
  const otp = generateOtp();
  const { row, otpExpiresAt } = await ctx.db.transaction(async (tx) => {
    const found = await findPasswordReset(tx, hashSignupToken(token), { forUpdate: true });
    // Read the clock after the lock: a second click must see the time since the first one's send.
    const now = new Date();
    const open = assertOpen(found, now);
    if (open.verifiedAt) {
      throw new AppError('not_allowed', 'Your code is already accepted. Set your new password.');
    }
    const waitMs = open.otpSentAt.getTime() + OTP_RESEND_SECONDS * SECOND_MS - now.getTime();
    if (waitMs > 0) throw waitError(ctx, waitMs, 'Wait a moment before you ask for a new code.');
    await assertEmailAllowance(ctx, tx, open.email, now);
    const expires = otpExpiry(now);
    await replaceResetOtp(tx, open.id, {
      otpHash: hashOtp(token, otp),
      otpExpiresAt: expires,
      otpSentAt: now,
    });
    return { row: open, otpExpiresAt: expires };
  });
  if (row.userId !== null) void sendInBackground(ctx, row.userId, row.email, otp);
  return started(token, row.email, otpExpiresAt);
}

/** Step 2. The try is counted before the code is compared (`takeResetAttempt`). */
export async function verifyPasswordResetOtp(
  ctx: PasswordResetContext,
  input: { token: string; otp: string },
): Promise<{ verified: true }> {
  const now = new Date();
  const tokenHash = hashSignupToken(input.token);
  const attempt = await takeResetAttempt(ctx.db, tokenHash, now);
  if (
    attempt &&
    otpMatches(attempt.otpHash, input.token, input.otp) &&
    (await markResetVerified(ctx.db, attempt.id, attempt.otpHash, now))
  ) {
    return { verified: true };
  }
  // Already verified (a double click, or a retry after a lost answer) is a success again.
  const row = assertOpen(await findPasswordReset(ctx.db, tokenHash), now);
  if (row.verifiedAt) return { verified: true };
  throw new AppError('otp_invalid');
}

/**
 * Step 3. Stores the new password, clears `must_change_password` and ends every session. The row is
 * locked and used up in the same transaction, so a second click gets 410 and a failure leaves the
 * reset usable. The user is checked again: they may have been switched off since the code was sent.
 * A login lock of the email is lifted, because the mailbox proved who this is.
 */
export async function completePasswordReset(
  ctx: PasswordResetContext,
  input: { token: string; newPassword: string },
): Promise<void> {
  const passwordHash = await hashPassword(input.newPassword);
  const email = await ctx.db.transaction(async (tx) => {
    const found = await findPasswordReset(tx, hashSignupToken(input.token), { forUpdate: true });
    const now = new Date();
    const row = assertOpen(found, now);
    if (!row.verifiedAt) {
      throw new AppError('otp_invalid', 'Enter the code we sent to your email first.');
    }
    const user = await findResettableUser(tx, row.email, now);
    const isSameUser = user?.id === row.userId;
    if (!user || !isSameUser) throw new AppError('password_reset_expired');
    // Before the tenant switch: the tenant role can't touch this table.
    await markResetCompleted(tx, row, now);

    await enterTenant(tx, user.companyId);
    await setPassword(tx, user.id, passwordHash, false);
    const sessionsEnded = await endAllSessions(tx, user.id);
    await writeAudit(
      tx,
      { companyId: user.companyId, userId: user.id, client: clientOf(ctx.request) },
      {
        action: 'auth.password.reset',
        entityType: 'user',
        entityId: user.id,
        changes: { sessionsEnded },
      },
    );
    return row.email;
  });
  await ctx.throttle.clear(email);
}
