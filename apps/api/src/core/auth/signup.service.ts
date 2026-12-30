/**
 * Public sign-up in steps (contract: `packages/shared/src/auth/signup.ts`, owner 2026-12-29).
 *
 *   start     a `signup_requests` row + the OTP email; no company or user yet
 *   resend    a new OTP on the same row (the old one dies)
 *   verify    the OTP proves the email address
 *   complete  company, trial, warehouses and Admin in ONE transaction, then the session starts
 *
 * Emails go out after the transaction that reserved the send, so no row lock or connection waits
 * for the mail server. If the email fails the reservation is given back, so an outage of ours does
 * not use up the visitor's sends.
 */
import {
  indiaToday,
  OTP_MAX_SENDS,
  OTP_RESEND_SECONDS,
  OTP_VALID_MINUTES,
  SIGNUP_VALID_HOURS,
  type SessionResponse,
  type SignupCompleteValues,
  type SignupStarted,
} from '@erp/shared';
import type { Tx } from '../../db/client.js';
import type { SignupRequestRow } from '../../db/schema/index.js';
import { clientOf, createdFields, writeAudit } from '../audit/audit.js';
import { insertTrialSubscription } from '../billing/company-subscription.js';
import { EmailError, EmailNotConfiguredError, type EmailSender } from '../email/email.js';
import { AppError, fieldErrors } from '../http/app-error.js';
import { findUserIdByEmail } from './auth.repo.js';
import { startSession, type FlowContext } from './auth.service.js';
import { createOrganization, emailTakenError, isEmailTaken } from './organization-setup.js';
import { hashPassword } from './password.js';
import { signupOtpMessage } from './signup-email.js';
import {
  generateOtp,
  generateSignupToken,
  hashOtp,
  hashSignupToken,
  otpMatches,
} from './signup-otp.js';
import {
  countOtpEmails,
  deleteSignupRequest,
  findSignupRequest,
  insertSignupRequest,
  lockSignupEmail,
  markSignupCompleted,
  markSignupVerified,
  replaceOtp,
  takeOtpAttempt,
  undoOtpSend,
} from './signup.repo.js';

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;

/**
 * OTP emails one address may get per hour over ALL its sign-ups (and all client IPs), so nobody can
 * flood a stranger's inbox. Two full sign-ups' worth.
 */
export const OTP_EMAILS_PER_HOUR = 2 * OTP_MAX_SENDS;

export interface SignupContext extends FlowContext {
  email: EmailSender;
  /** Development only (`app.logsUnsentOtp`): log the OTP when email is not set up. */
  logsUnsentOtp: boolean;
}

/** Parsed first step (shared `signupStartSchema` output). */
export interface SignupStartValues {
  name: string;
  email: string;
  mobile: string | null;
  password: string;
}

/** 429 with the wait time in the header and in `details`, as the per-IP limit answers it. */
export function waitError(
  ctx: Pick<FlowContext, 'reply'>,
  waitMs: number,
  message: string,
): AppError {
  const retryAfterSeconds = Math.max(1, Math.ceil(waitMs / SECOND_MS));
  ctx.reply.header('retry-after', String(retryAfterSeconds));
  return new AppError('rate_limited', message, { retryAfterSeconds });
}

/** Refuses another OTP email to `email` this hour. The lock holds until `tx` ends. */
async function assertEmailAllowance(
  ctx: SignupContext,
  tx: Tx,
  email: string,
  now: Date,
): Promise<void> {
  await lockSignupEmail(tx, email);
  const { sent, oldestSentAt } = await countOtpEmails(tx, email, new Date(now.getTime() - HOUR_MS));
  if (sent < OTP_EMAILS_PER_HOUR) return;
  const freeAt = (oldestSentAt ?? now).getTime() + HOUR_MS;
  throw waitError(
    ctx,
    freeAt - now.getTime(),
    'Too many codes were sent to this email. Try again in an hour.',
  );
}

/** Sends the OTP; `undo` gives the reserved send back when the email could not go out. */
async function sendOtp(
  ctx: SignupContext,
  to: string,
  otp: string,
  undo: () => Promise<void>,
): Promise<void> {
  try {
    await ctx.email.send(signupOtpMessage(to, otp));
  } catch (error) {
    if (ctx.logsUnsentOtp && error instanceof EmailNotConfiguredError) {
      ctx.request.log.warn({ otp }, 'development: email is not set up, sign-up code logged');
      return;
    }
    await undo();
    if (!(error instanceof EmailError)) throw error;
    throw new AppError(
      'service_unavailable',
      'We could not send the code to your email. Try again in a few minutes.',
      undefined,
      { cause: error },
    );
  }
}

function started(token: string, email: string, otpExpiresAt: Date): SignupStarted {
  return {
    token,
    email,
    otpExpiresAt: otpExpiresAt.toISOString(),
    resendAfterSeconds: OTP_RESEND_SECONDS,
  };
}

export function otpExpiry(now: Date): Date {
  return new Date(now.getTime() + OTP_VALID_MINUTES * MINUTE_MS);
}

/** Step 1. 409 `email_taken` for an email that already has an account. */
export async function startSignup(
  ctx: SignupContext,
  input: SignupStartValues,
): Promise<SignupStarted> {
  const { name, email, mobile } = input;
  if (mobile === null) {
    throw fieldErrors([{ path: 'mobile', message: 'Enter your mobile number.' }]);
  }
  if (await findUserIdByEmail(ctx.db, email)) throw emailTakenError();

  const passwordHash = await hashPassword(input.password);
  const token = generateSignupToken();
  const otp = generateOtp();
  const now = new Date();
  const otpExpiresAt = otpExpiry(now);
  const id = await ctx.db.transaction(async (tx) => {
    await assertEmailAllowance(ctx, tx, email, now);
    return insertSignupRequest(tx, {
      tokenHash: hashSignupToken(token),
      name,
      email,
      mobile,
      passwordHash,
      otpHash: hashOtp(token, otp),
      otpExpiresAt,
      otpSentAt: now,
      expiresAt: new Date(now.getTime() + SIGNUP_VALID_HOURS * HOUR_MS),
    });
  });
  // The browser never gets the token of a failed start, so its row is useless: delete it.
  await sendOtp(ctx, email, otp, () => deleteSignupRequest(ctx.db, id));
  return started(token, email, otpExpiresAt);
}

/** The sign-up if it can still be used, else 410 `signup_expired`. */
function assertOpen(row: SignupRequestRow | null, now: Date): SignupRequestRow {
  if (row?.completedAt) {
    throw new AppError('signup_expired', 'This sign-up is already completed. Log in instead.');
  }
  if (!row || row.expiresAt <= now) throw new AppError('signup_expired');
  return row;
}

function assertMayResend(ctx: SignupContext, row: SignupRequestRow, now: Date): void {
  if (row.verifiedAt) {
    throw new AppError('not_allowed', 'Your email is already verified. Continue the sign-up.');
  }
  if (row.otpSendCount >= OTP_MAX_SENDS) {
    throw new AppError(
      'rate_limited',
      `We already sent ${String(OTP_MAX_SENDS)} codes for this sign-up. Start the sign-up again.`,
    );
  }
  const waitMs = row.otpSentAt.getTime() + OTP_RESEND_SECONDS * SECOND_MS - now.getTime();
  if (waitMs > 0) throw waitError(ctx, waitMs, 'Wait a moment before you ask for a new code.');
}

/** A new OTP for the same sign-up. The row lock makes two clicks send one email. */
export async function resendSignupOtp(
  ctx: SignupContext,
  input: { token: string },
): Promise<SignupStarted> {
  const { token } = input;
  const otp = generateOtp();
  const otpHash = hashOtp(token, otp);
  const { before, otpExpiresAt } = await ctx.db.transaction(async (tx) => {
    const found = await findSignupRequest(tx, hashSignupToken(token), { forUpdate: true });
    // Read the clock after the lock: a second click must see the time since the first one's send.
    const now = new Date();
    const row = assertOpen(found, now);
    assertMayResend(ctx, row, now);
    await assertEmailAllowance(ctx, tx, row.email, now);
    const expires = otpExpiry(now);
    await replaceOtp(tx, row.id, { otpHash, otpExpiresAt: expires, otpSentAt: now });
    return { before: row, otpExpiresAt: expires };
  });
  await sendOtp(ctx, before.email, otp, () => undoOtpSend(ctx.db, before.id, otpHash, before));
  return started(token, before.email, otpExpiresAt);
}

/** Step 2. The try is counted before the code is compared (`takeOtpAttempt`). */
export async function verifySignupOtp(
  ctx: SignupContext,
  input: { token: string; otp: string },
): Promise<{ verified: true }> {
  const now = new Date();
  const tokenHash = hashSignupToken(input.token);
  const attempt = await takeOtpAttempt(ctx.db, tokenHash, now);
  if (
    attempt &&
    otpMatches(attempt.otpHash, input.token, input.otp) &&
    (await markSignupVerified(ctx.db, attempt.id, attempt.otpHash, now))
  ) {
    return { verified: true };
  }
  // Already verified (a double click, or a retry after a lost answer) is a success again.
  const row = assertOpen(await findSignupRequest(ctx.db, tokenHash), now);
  if (row.verifiedAt) return { verified: true };
  throw new AppError('otp_invalid');
}

async function createSignedUpOrganization(
  ctx: SignupContext,
  tx: Tx,
  input: SignupCompleteValues,
): Promise<string> {
  const found = await findSignupRequest(tx, hashSignupToken(input.token), { forUpdate: true });
  const now = new Date();
  const row = assertOpen(found, now);
  if (!row.verifiedAt) {
    throw new AppError('otp_invalid', 'Enter the code we sent to your email first.');
  }
  // Before the tenant switch inside `createOrganization`: the tenant role can't touch this table.
  await markSignupCompleted(tx, row.id, now);
  const { companyName, businessType, stateCode, gstin, warehouses } = input;
  const { companyId, adminUserId } = await createOrganization(tx, {
    companyName,
    profile: { businessType, stateCode, gstin },
    warehouses,
    admin: {
      name: row.name,
      email: row.email,
      mobile: row.mobile,
      passwordHash: row.passwordHash,
      mustChangePassword: false,
    },
    beforeTenant: (id) => insertTrialSubscription(tx, id, indiaToday(now)),
  });
  // The transaction now runs as the tenant role, bound to the new company.
  await writeAudit(
    tx,
    { companyId, userId: adminUserId, client: clientOf(ctx.request) },
    {
      action: 'auth.signup',
      entityType: 'company',
      entityId: companyId,
      changes: createdFields({
        companyName,
        userEmail: row.email,
        businessType,
        stateCode,
        gstin,
        warehouses,
      }),
    },
  );
  return adminUserId;
}

/**
 * Step 3. The row is locked and marked completed in the transaction that creates the organization:
 * a second click waits, then gets 410; a failure rolls the mark back, so the visitor can try again.
 * Two sign-ups of one email are decided by the user email key (409 `email_taken`).
 */
export async function completeSignup(
  ctx: SignupContext,
  input: SignupCompleteValues,
): Promise<SessionResponse> {
  let userId: string;
  try {
    userId = await ctx.db.transaction((tx) => createSignedUpOrganization(ctx, tx, input));
  } catch (error) {
    if (isEmailTaken(error)) throw emailTakenError();
    throw error;
  }
  return startSession(ctx, userId, 'signup');
}
