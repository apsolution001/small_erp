/**
 * The guard for authenticated routes. Use both halves on every protected route:
 *
 *   app.withTypeProvider<ZodTypeProvider>().get(url, { preParsing: authGuard(), schema }, (request) => {
 *     const { company } = requireAuth(request); // company.id = the tenant of every query
 *     …
 *   });
 *
 * - `authGuard()` rejects in `preParsing`: after the rate limit and the session lookup (both run
 *   earlier), BEFORE the body is read, so an anonymous client cannot make the server parse a body
 *   or learn its schema from validation errors.
 * - `requireAuth(request)` returns the typed, non-null context inside the handler.
 *
 * Answers: 401 `unauthorized` without a valid session; 403 `password_change_required` while the
 * user must change a temporary password (only session, logout and change password pass, via
 * `allowPendingPasswordChange`). Permission checks per role will sit next to this guard later.
 */
import type { FastifyRequest, preParsingHookHandler } from 'fastify';
import { AppError } from '../http/app-error.js';
import type { AuthContext } from './auth-context.js';

export interface GuardOptions {
  /** Let a user who must change their password through (session, logout, change password). */
  allowPendingPasswordChange?: boolean;
}

export function requireAuth(request: FastifyRequest, options: GuardOptions = {}): AuthContext {
  const { auth } = request;
  if (!auth) throw new AppError('unauthorized');
  if (auth.user.mustChangePassword && options.allowPendingPasswordChange !== true) {
    throw new AppError('password_change_required');
  }
  return auth;
}

export function authGuard(options: GuardOptions = {}): preParsingHookHandler {
  return (request, _reply, payload, done) => {
    try {
      requireAuth(request, options);
    } catch (error) {
      done(error as Error);
      return;
    }
    done(null, payload);
  };
}
