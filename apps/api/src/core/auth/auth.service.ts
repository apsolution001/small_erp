/**
 * The login flows behind the contract `/api/auth/*` routes. Sessions and cookies are made by
 * Better Auth (`startErpSession`, `endErpSession`); this file decides WHEN, and keeps the login
 * answer identical for an unknown email and a wrong password.
 */
import type { SessionResponse } from '@erp/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Db } from '../../db/client.js';
import { AppError } from '../http/app-error.js';
import { toSessionResponse, type AuthContext } from './auth-context.js';
import {
  deleteSessionsOfUser,
  findLoginCandidate,
  findPasswordHash,
  insertCompanyWithAdmin,
  isUniqueViolation,
  loadSessionSubject,
  setPassword,
  USER_EMAIL_UNIQUE,
} from './auth.repo.js';
import type { SmallErpAuth } from './better-auth.js';
import { appendSetCookies, clientInfo, requestHeaders, setCookiesOf } from './http.js';
import type { LoginThrottle } from './login-throttle.js';
import { hashPassword, passwordMatches } from './password.js';

export interface FlowContext {
  db: Db;
  auth: SmallErpAuth;
  throttle: LoginThrottle;
  request: FastifyRequest;
  reply: FastifyReply;
}

/** Parsed sign-up body (shared `signupRequestSchema` output). */
export interface SignupInput {
  companyName: string;
  name: string;
  email: string;
  mobile: string | null;
  password: string;
}

/** Signs `userId` in on this browser (Better Auth cookie) and returns the contract session. */
async function startSession(ctx: FlowContext, userId: string): Promise<SessionResponse> {
  const result = await ctx.auth.api.startErpSession({
    body: { userId, ...clientInfo(ctx.request) },
    headers: requestHeaders(ctx.request),
    returnHeaders: true,
  });
  appendSetCookies(ctx.reply, setCookiesOf(result.headers));
  const subject = await loadSessionSubject(ctx.db, userId);
  if (!subject) throw new Error(`User ${userId} vanished right after its session was created`);
  return toSessionResponse(subject);
}

/** 429 `account_locked` with `Retry-After`. */
function lockedError(ctx: FlowContext, retryAfterSeconds: number): AppError {
  ctx.reply.header('retry-after', String(retryAfterSeconds));
  return new AppError('account_locked', undefined, { retryAfterSeconds });
}

/**
 * Public sign-up: the company, its first user (the company's first admin) and the credential are
 * created in ONE transaction, then the user is signed in. 409 `email_taken` for any email that
 * already has an account (emails are stored lower-case, so case does not matter).
 */
export async function signUp(ctx: FlowContext, input: SignupInput): Promise<SessionResponse> {
  const passwordHash = await hashPassword(input.password);
  let userId: string;
  try {
    userId = await ctx.db.transaction((tx) =>
      insertCompanyWithAdmin(tx, {
        companyName: input.companyName,
        name: input.name,
        email: input.email,
        mobile: input.mobile,
        passwordHash,
      }),
    );
  } catch (error) {
    // The unique key decides, so two sign-ups for one email at the same moment cannot both win.
    if (isUniqueViolation(error, USER_EMAIL_UNIQUE)) throw new AppError('email_taken');
    throw error;
  }
  return startSession(ctx, userId);
}

/**
 * Login. Lockout first (a locked email is refused even with the right password), then one generic
 * 401 for an unknown email and a wrong password, with equal timing. `account_disabled` is only
 * told after a correct password, so it reveals nothing to someone who does not own the account.
 */
export async function logIn(
  ctx: FlowContext,
  input: { email: string; password: string },
): Promise<SessionResponse> {
  const attempt = await ctx.throttle.begin(input.email);
  if (!attempt.allowed) throw lockedError(ctx, attempt.retryAfterSeconds);

  const found = await findLoginCandidate(ctx.db, input.email);
  const matches = await passwordMatches(found?.passwordHash ?? null, input.password);
  if (!found || !matches) {
    await ctx.throttle.fail(input.email);
    throw new AppError('invalid_credentials');
  }
  await ctx.throttle.clear(input.email);
  if (!found.isActive) throw new AppError('account_disabled');
  return startSession(ctx, found.userId);
}

/** Logout: the session row is deleted and the cookie cleared. Fine without a session. */
export async function logOut(ctx: FlowContext): Promise<void> {
  const result = await ctx.auth.api.endErpSession({
    headers: requestHeaders(ctx.request),
    returnHeaders: true,
  });
  appendSetCookies(ctx.reply, setCookiesOf(result.headers));
}

/**
 * Change password: checks the current password (counted by the same per-email lockout as login,
 * so a stolen session cannot be used to guess it), stores the new hash, clears
 * `must_change_password` and ends the user's OTHER sessions. This browser stays signed in.
 */
export async function changePassword(
  ctx: FlowContext,
  signedIn: AuthContext,
  input: { currentPassword: string; newPassword: string },
): Promise<SessionResponse> {
  const { id: userId, email } = signedIn.user;
  const attempt = await ctx.throttle.begin(email);
  if (!attempt.allowed) throw lockedError(ctx, attempt.retryAfterSeconds);

  const currentHash = await findPasswordHash(ctx.db, userId);
  if (!(await passwordMatches(currentHash, input.currentPassword))) {
    await ctx.throttle.fail(email);
    throw new AppError('invalid_credentials', 'Your current password is wrong. Try again.');
  }
  await ctx.throttle.clear(email);

  const newHash = await hashPassword(input.newPassword);
  await ctx.db.transaction(async (tx) => {
    await setPassword(tx, userId, newHash, false);
    await deleteSessionsOfUser(tx, userId, signedIn.sessionId);
  });
  const subject = await loadSessionSubject(ctx.db, userId);
  if (!subject) throw new AppError('unauthorized');
  return toSessionResponse(subject);
}
