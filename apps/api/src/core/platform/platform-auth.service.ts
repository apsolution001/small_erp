/**
 * Platform login flows behind `/api/platform/auth/*`. Same guarantees as the organization login
 * (core/auth/auth.service.ts), on the platform's own tables and cookie:
 *
 * - Lockout first (the shared per-email throttle, keys namespaced `platform:` so an organization
 *   email and a platform email never share a count), then ONE generic 401 for an unknown email and
 *   a wrong password, with equal timing (`passwordMatches` checks a dummy hash for unknown emails).
 * - `account_disabled` is told only after a correct password.
 * - Every event writes a platform audit row (`platform_audit_log`):
 *     platform.auth.login.success / platform.auth.login.failed / platform.auth.lockout.engaged
 *     platform.auth.logout
 *     platform.auth.password.changed / platform.auth.password.change_failed
 *   A refused login keeps the email as typed next to its SHA-256 (`loginAttemptChanges`, owner
 *   decision 2026-12-16), so the master admin login audit can show it.
 * - Several devices may be signed in at once (no one-device rule for the team); changing the
 *   password ends every OTHER session.
 */
import type { PlatformSessionResponse } from '@erp/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Db } from '../../db/client.js';
import { loginAttemptChanges } from '../audit/audit.js';
import { clientInfo, appendSetCookies } from '../auth/http.js';
import type { LoginThrottle } from '../auth/login-throttle.js';
import { hashPassword, passwordMatches } from '../auth/password.js';
import { AppError } from '../http/app-error.js';
import { toPlatformSessionResponse, type PlatformAuthContext } from './platform-auth-context.js';
import {
  deleteExpiredPlatformSessions,
  deleteOtherPlatformSessions,
  deletePlatformSessionByToken,
  findPlatformPasswordHash,
  findPlatformUserByEmail,
  findPlatformUserSummary,
  insertPlatformSession,
  setPlatformLastLogin,
  setPlatformPassword,
  type PlatformLoginCandidate,
} from './platform-auth.repo.js';
import { platformActorOf, writePlatformAudit, type PlatformAuditActor } from './platform-audit.js';
import {
  clearedPlatformSessionCookie,
  hashPlatformSessionToken,
  newPlatformSessionToken,
  PLATFORM_SESSION_TTL_MS,
  platformSessionCookie,
  readPlatformToken,
  type PlatformCookieSettings,
} from './platform-session.js';

export interface PlatformFlowContext {
  db: Db;
  throttle: LoginThrottle;
  cookie: PlatformCookieSettings;
  request: FastifyRequest;
  reply: FastifyReply;
  now: () => Date;
}

/** Lockout key of a platform email (kept apart from organization logins of the same address). */
function throttleKey(email: string): string {
  return `platform:${email}`;
}

function anonymousActor(ctx: PlatformFlowContext): PlatformAuditActor {
  return platformActorOf(ctx.request, null);
}

function currentTokenHash(ctx: PlatformFlowContext): string | null {
  const token = readPlatformToken(ctx.request.headers.cookie, ctx.cookie);
  return token === null ? null : hashPlatformSessionToken(token);
}

async function auditLoginRefused(
  ctx: PlatformFlowContext,
  email: string,
  found: PlatformLoginCandidate | null,
  reason: 'wrong_password' | 'unknown_email' | 'account_locked' | 'account_disabled',
  lockEngaged = false,
): Promise<void> {
  const changes = loginAttemptChanges(reason, email);
  const target = found ? { entityType: 'platform_user', entityId: found.id } : {};
  await ctx.db.transaction(async (tx) => {
    const actor = anonymousActor(ctx);
    await writePlatformAudit(tx, actor, {
      action: 'platform.auth.login.failed',
      outcome: reason === 'wrong_password' || reason === 'unknown_email' ? 'failed' : 'denied',
      ...target,
      changes,
    });
    if (lockEngaged) {
      await writePlatformAudit(tx, actor, {
        action: 'platform.auth.lockout.engaged',
        ...target,
        changes,
      });
    }
  });
}

function lockedError(ctx: PlatformFlowContext, retryAfterSeconds: number): AppError {
  ctx.reply.header('retry-after', String(retryAfterSeconds));
  return new AppError('account_locked', undefined, { retryAfterSeconds });
}

/**
 * Starts a session for `user` on this browser: a session the browser already holds is ended
 * first, the user's expired sessions are cleaned up, the login is recorded and audited, all in
 * one transaction; then the cookie is set.
 */
async function startSession(
  ctx: PlatformFlowContext,
  user: PlatformLoginCandidate,
): Promise<PlatformSessionResponse> {
  const now = ctx.now();
  const token = newPlatformSessionToken();
  const expiresAt = new Date(now.getTime() + PLATFORM_SESSION_TTL_MS);
  const previous = currentTokenHash(ctx);
  const sessionId = await ctx.db.transaction(async (tx) => {
    if (previous !== null) await deletePlatformSessionByToken(tx, previous);
    await deleteExpiredPlatformSessions(tx, user.id, now);
    const id = await insertPlatformSession(tx, {
      platformUserId: user.id,
      tokenHash: hashPlatformSessionToken(token),
      expiresAt,
      ...clientInfo(ctx.request),
    });
    await setPlatformLastLogin(tx, user.id, now);
    await writePlatformAudit(
      tx,
      { ...anonymousActor(ctx), platformUserId: user.id },
      { action: 'platform.auth.login.success', entityType: 'platform_session', entityId: id },
    );
    return id;
  });
  appendSetCookies(ctx.reply, [platformSessionCookie(ctx.cookie, token, expiresAt, now)]);
  const summary = {
    id: user.id,
    name: user.name,
    email: user.email,
    mustChangePassword: user.mustChangePassword,
  };
  return toPlatformSessionResponse({ user: summary, sessionId, expiresAt });
}

export async function logIn(
  ctx: PlatformFlowContext,
  input: { email: string; password: string },
): Promise<PlatformSessionResponse> {
  const key = throttleKey(input.email);
  const attempt = await ctx.throttle.begin(key);
  if (!attempt.allowed) {
    const locked = await findPlatformUserByEmail(ctx.db, input.email);
    await auditLoginRefused(ctx, input.email, locked, 'account_locked');
    throw lockedError(ctx, attempt.retryAfterSeconds);
  }

  const found = await findPlatformUserByEmail(ctx.db, input.email);
  const matches = await passwordMatches(found?.passwordHash ?? null, input.password);
  if (!found || !matches) {
    const { lockEngaged } = await ctx.throttle.fail(key);
    await auditLoginRefused(
      ctx,
      input.email,
      found,
      found ? 'wrong_password' : 'unknown_email',
      lockEngaged,
    );
    throw new AppError('invalid_credentials');
  }
  await ctx.throttle.clear(key);
  if (!found.isActive) {
    await auditLoginRefused(ctx, input.email, found, 'account_disabled');
    throw new AppError('account_disabled', 'This account is switched off.');
  }
  return startSession(ctx, found);
}

/** Ends this browser's platform session (if any) and clears the cookie. Fine without a session. */
export async function logOut(ctx: PlatformFlowContext): Promise<void> {
  const tokenHash = currentTokenHash(ctx);
  if (tokenHash !== null) {
    await ctx.db.transaction(async (tx) => {
      const ended = await deletePlatformSessionByToken(tx, tokenHash);
      if (ended) {
        await writePlatformAudit(
          tx,
          { ...anonymousActor(ctx), platformUserId: ended.platformUserId },
          { action: 'platform.auth.logout', entityType: 'platform_session', entityId: ended.id },
        );
      }
    });
  }
  appendSetCookies(ctx.reply, [clearedPlatformSessionCookie(ctx.cookie)]);
}

/**
 * Change password: checks the current one (counted by the same lockout as login), stores the new
 * hash, clears `must_change_password` and ends the user's OTHER sessions. This browser stays
 * signed in.
 */
export async function changePassword(
  ctx: PlatformFlowContext,
  signedIn: PlatformAuthContext,
  input: { currentPassword: string; newPassword: string },
): Promise<PlatformSessionResponse> {
  const { id: userId, email } = signedIn.user;
  const key = throttleKey(email);
  const actor = platformActorOf(ctx.request, signedIn);
  const target = { entityType: 'platform_user', entityId: userId };
  const attempt = await ctx.throttle.begin(key);
  if (!attempt.allowed) throw lockedError(ctx, attempt.retryAfterSeconds);

  const currentHash = await findPlatformPasswordHash(ctx.db, userId);
  if (!(await passwordMatches(currentHash, input.currentPassword))) {
    const { lockEngaged } = await ctx.throttle.fail(key);
    await ctx.db.transaction(async (tx) => {
      await writePlatformAudit(tx, actor, {
        action: 'platform.auth.password.change_failed',
        outcome: 'failed',
        ...target,
      });
      if (lockEngaged) {
        await writePlatformAudit(tx, actor, { action: 'platform.auth.lockout.engaged', ...target });
      }
    });
    throw new AppError('invalid_credentials', 'Your current password is wrong. Try again.');
  }
  await ctx.throttle.clear(key);

  const newHash = await hashPassword(input.newPassword);
  const user = await ctx.db.transaction(async (tx) => {
    await setPlatformPassword(tx, userId, newHash, false);
    const ended = await deleteOtherPlatformSessions(tx, userId, signedIn.sessionId);
    await writePlatformAudit(tx, actor, {
      action: 'platform.auth.password.changed',
      ...target,
      changes: { sessionsEnded: ended },
    });
    return findPlatformUserSummary(tx, userId);
  });
  if (!user) throw new Error(`Platform user ${userId} vanished while changing the password`);
  return toPlatformSessionResponse({ ...signedIn, user });
}
