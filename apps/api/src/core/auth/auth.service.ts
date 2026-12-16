/**
 * The login flows behind the contract `/api/auth/*` routes. Sessions and cookies are made by
 * Better Auth (`startErpSession`, `endErpSession`); this file decides WHEN, keeps the login answer
 * identical for an unknown email and a wrong password, applies the one-device rule and writes the
 * audit trail of every auth event (SEC-005):
 *
 *   auth.signup                company + roles + document prefixes + first Admin user created
 *   auth.login.success         a session was started
 *   auth.login.failed          wrong password, unknown email, locked email, switched-off
 *                              account or suspended organization (typed email + its SHA-256)
 *   auth.lockout.engaged       this failure locked the email for 15 minutes (a login: the same
 *                              changes as its failed row, anonymous for an unknown email; a
 *                              password change: reason `password_change_failed`)
 *   auth.session_replaced      an older session ended by a newer login / password change
 *   auth.logout                the session was ended by its user
 *   auth.password.changed / auth.password.change_failed
 */
import { indiaToday, type LoginAuditReason, type SessionResponse } from '@erp/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Db, Tx } from '../../db/client.js';
import { clientOf, loginAttemptChanges, writeAudit, type AuditActor } from '../audit/audit.js';
import { insertTrialSubscription, loadSubscriptionState } from '../billing/company-subscription.js';
import { AppError } from '../http/app-error.js';
import { enterTenantOfUser, withoutTenant, withTenant } from '../tenant/with-tenant.js';
import { toSessionResponse, type AuthContext } from './auth-context.js';
import {
  findLoginCandidate,
  findPasswordHash,
  loadSessionSubjectIn,
  setPassword,
  type LoginCandidate,
} from './auth.repo.js';
import type { SmallErpAuth } from './better-auth.js';
import { appendSetCookies, clientInfo, requestHeaders, setCookiesOf } from './http.js';
import type { LoginThrottle } from './login-throttle.js';
import { createOrganization, emailTakenError, isEmailTaken } from './organization-setup.js';
import { hashPassword, passwordMatches } from './password.js';
import { replaceOlderSessions, replaceOtherSessions } from './sessions.js';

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

/** `changes.reason` of a lockout engaged by wrong current passwords on "Change password". */
const PASSWORD_CHANGE_LOCKOUT_REASON = 'password_change_failed' satisfies LoginAuditReason;

function actorFor(ctx: FlowContext, companyId: string | null, userId: string | null): AuditActor {
  return { companyId, userId, client: clientOf(ctx.request) };
}

/** The session answer for `userId`, read in `tx` (already bound to the user's company). */
async function sessionAnswer(tx: Tx, userId: string): Promise<SessionResponse> {
  const subject = await loadSessionSubjectIn(tx, userId);
  if (!subject) throw new Error(`User ${userId} vanished right after its session was created`);
  return toSessionResponse(subject);
}

/**
 * Signs `userId` in on this browser (Better Auth cookie), then — in one transaction bound to the
 * user's company — ends the user's older sessions (one device at a time), writes the audit rows
 * and reads the contract session.
 */
async function startSession(
  ctx: FlowContext,
  userId: string,
  reason: 'login' | 'signup',
): Promise<SessionResponse> {
  const result = await ctx.auth.api.startErpSession({
    body: { userId, ...clientInfo(ctx.request) },
    headers: requestHeaders(ctx.request),
    returnHeaders: true,
  });
  appendSetCookies(ctx.reply, setCookiesOf(result.headers));
  const newSessionId = result.response.sessionId;

  return ctx.db.transaction(async (tx) => {
    const companyId = await enterTenantOfUser(tx, userId);
    if (companyId === null) throw new Error(`User ${userId} has no company`);
    const actor = { ...actorFor(ctx, companyId, userId), userId };
    await replaceOlderSessions(tx, actor, newSessionId, reason);
    if (reason === 'login') {
      await writeAudit(tx, actor, {
        action: 'auth.login.success',
        entityType: 'session',
        entityId: newSessionId,
      });
    }
    return sessionAnswer(tx, userId);
  });
}

/** 429 `account_locked` with `Retry-After`. */
function lockedError(ctx: FlowContext, retryAfterSeconds: number): AppError {
  ctx.reply.header('retry-after', String(retryAfterSeconds));
  return new AppError('account_locked', undefined, { retryAfterSeconds });
}

/**
 * Public sign-up: the company, its free trial subscription, its three default roles, its default
 * document number prefixes, its first user (Admin) and the credential are created in ONE transaction, then the user is signed in. 409 `email_taken` for any email that
 * already has an account (emails are stored lower-case, so case does not matter).
 */
export async function signUp(ctx: FlowContext, input: SignupInput): Promise<SessionResponse> {
  const passwordHash = await hashPassword(input.password);
  let userId: string;
  try {
    userId = await ctx.db.transaction(async (tx) => {
      // The one organization set-up path (organization-setup.ts), shared with the team's
      // "Create organization". The free trial starts with the company, before the tenant switch:
      // the tenant role may only read subscriptions (core/billing/company-subscription.ts).
      const { companyId, adminUserId } = await createOrganization(tx, {
        companyName: input.companyName,
        admin: {
          name: input.name,
          email: input.email,
          mobile: input.mobile,
          passwordHash,
          mustChangePassword: false,
        },
        beforeTenant: (id) => insertTrialSubscription(tx, id, indiaToday(new Date())),
      });
      // The transaction now runs as the tenant role, bound to the new company.
      await writeAudit(tx, actorFor(ctx, companyId, adminUserId), {
        action: 'auth.signup',
        entityType: 'company',
        entityId: companyId,
        changes: { companyName: { to: input.companyName }, userEmail: { to: input.email } },
      });
      return adminUserId;
    });
  } catch (error) {
    if (isEmailTaken(error)) throw emailTakenError();
    throw error;
  }
  return startSession(ctx, userId, 'signup');
}

/**
 * Audits a refused login. A known account's row goes to its company (the admin may see it); an
 * unknown email has no company. Every row keeps the email as typed next to its SHA-256
 * (`loginAttemptChanges`, owner decision 2026-12-16), so the master admin login audit can show it.
 */
async function auditLoginRefused(
  ctx: FlowContext,
  email: string,
  found: LoginCandidate | null,
  reason:
    | 'wrong_password'
    | 'unknown_email'
    | 'account_locked'
    | 'account_disabled'
    | 'organization_suspended',
  lockEngaged = false,
): Promise<void> {
  const changes = loginAttemptChanges(reason, email);
  if (!found) {
    // The lockout counts per typed email whether or not an account has it (login-throttle.ts), so
    // brute force on a non-existent email engages it too: that lockout is audited, anonymous, in
    // the same transaction as the failed attempt (as the team flow does, platform-auth.service.ts).
    await withoutTenant(ctx.db, async (tx) => {
      const actor = actorFor(ctx, null, null);
      await writeAudit(tx, actor, { action: 'auth.login.failed', outcome: 'failed', changes });
      if (lockEngaged) await writeAudit(tx, actor, { action: 'auth.lockout.engaged', changes });
    });
    return;
  }
  await withTenant(ctx.db, found.companyId, async (t) => {
    const actor = actorFor(ctx, found.companyId, null);
    const target = { entityType: 'user', entityId: found.userId };
    await writeAudit(t.tx, actor, {
      action: 'auth.login.failed',
      outcome: reason === 'wrong_password' ? 'failed' : 'denied',
      ...target,
      changes,
    });
    if (lockEngaged) {
      await writeAudit(t.tx, actor, { action: 'auth.lockout.engaged', ...target, changes });
    }
  });
}

/**
 * Login. Lockout first (a locked email is refused even with the right password), then one generic
 * 401 for an unknown email and a wrong password, with equal timing. `account_disabled` is only
 * told after a correct password, so it reveals nothing to someone who does not own the account;
 * `organization_suspended` likewise (and after `account_disabled`). An expired (read-only)
 * organization may still log in. A successful login ends the user's other sessions (one device at
 * a time).
 */
export async function logIn(
  ctx: FlowContext,
  input: { email: string; password: string },
): Promise<SessionResponse> {
  const attempt = await ctx.throttle.begin(input.email);
  if (!attempt.allowed) {
    const locked = await findLoginCandidate(ctx.db, input.email);
    await auditLoginRefused(ctx, input.email, locked, 'account_locked');
    throw lockedError(ctx, attempt.retryAfterSeconds);
  }

  const found = await findLoginCandidate(ctx.db, input.email);
  const matches = await passwordMatches(found?.passwordHash ?? null, input.password);
  if (!found || !matches) {
    const { lockEngaged } = await ctx.throttle.fail(input.email);
    await auditLoginRefused(
      ctx,
      input.email,
      found,
      found ? 'wrong_password' : 'unknown_email',
      lockEngaged,
    );
    throw new AppError('invalid_credentials');
  }
  await ctx.throttle.clear(input.email);
  if (!found.isActive) {
    await auditLoginRefused(ctx, input.email, found, 'account_disabled');
    throw new AppError('account_disabled');
  }
  // Suspended by the Cipherverse team: nobody in the organization may log in (owner 2026-12-15).
  // Read on the API's own connection (the company is known, no tenant transaction is open yet).
  // A suspension landing between this read and the session start is still caught: the access
  // hook re-checks it on every request (core/permissions/access.plugin.ts).
  const { access } = await loadSubscriptionState(ctx.db, found.companyId, new Date());
  if (access === 'none') {
    await auditLoginRefused(ctx, input.email, found, 'organization_suspended');
    throw new AppError('organization_suspended');
  }
  return startSession(ctx, found.userId, 'login');
}

/** Logout: the session row is deleted and the cookie cleared. Fine without a session. */
export async function logOut(ctx: FlowContext): Promise<void> {
  const signedIn = ctx.request.auth;
  const result = await ctx.auth.api.endErpSession({
    headers: requestHeaders(ctx.request),
    returnHeaders: true,
  });
  appendSetCookies(ctx.reply, setCookiesOf(result.headers));
  if (signedIn) {
    await withTenant(ctx.db, signedIn.company.id, (t) =>
      writeAudit(t.tx, actorFor(ctx, signedIn.company.id, signedIn.user.id), {
        action: 'auth.logout',
        entityType: 'session',
        entityId: signedIn.sessionId,
      }),
    );
  }
}

/**
 * Change password: checks the current password (counted by the same per-email lockout as login,
 * so a stolen session cannot be used to guess it), stores the new hash, clears
 * `must_change_password` and ends the user's OTHER sessions (audited). This browser stays signed in.
 */
export async function changePassword(
  ctx: FlowContext,
  signedIn: AuthContext,
  input: { currentPassword: string; newPassword: string },
): Promise<SessionResponse> {
  const { id: userId, email } = signedIn.user;
  const companyId = signedIn.company.id;
  const actor = { ...actorFor(ctx, companyId, userId), userId };
  const attempt = await ctx.throttle.begin(email);
  if (!attempt.allowed) throw lockedError(ctx, attempt.retryAfterSeconds);

  const currentHash = await findPasswordHash(ctx.db, userId);
  if (!(await passwordMatches(currentHash, input.currentPassword))) {
    const { lockEngaged } = await ctx.throttle.fail(email);
    await withTenant(ctx.db, companyId, async (t) => {
      const target = { entityType: 'user', entityId: userId };
      await writeAudit(t.tx, actor, {
        action: 'auth.password.change_failed',
        outcome: 'failed',
        ...target,
      });
      if (lockEngaged) {
        // The reason tells the login audit this lockout came from "Change password", not from
        // failed logins (none precede it). The user is known, so no typed email is kept.
        await writeAudit(t.tx, actor, {
          action: 'auth.lockout.engaged',
          ...target,
          changes: { reason: PASSWORD_CHANGE_LOCKOUT_REASON },
        });
      }
    });
    throw new AppError('invalid_credentials', 'Your current password is wrong. Try again.');
  }
  await ctx.throttle.clear(email);

  const newHash = await hashPassword(input.newPassword);
  return withTenant(ctx.db, companyId, async (t) => {
    await setPassword(t.tx, userId, newHash, false);
    const ended = await replaceOtherSessions(t.tx, actor, signedIn.sessionId);
    await writeAudit(t.tx, actor, {
      action: 'auth.password.changed',
      entityType: 'user',
      entityId: userId,
      changes: { sessionsEnded: ended },
    });
    return sessionAnswer(t.tx, userId);
  });
}
