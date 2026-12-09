/**
 * `requireAuth(request)`: the typed, non-null `request.auth` inside a handler.
 *
 * It enforces nothing new: the access hook (core/permissions/access.plugin.ts) has already
 * checked the route's `config.access` (session, password-change rule, permission) before the body
 * was read. Calling it on a `'public'` route without a session still answers 401, as a safety net.
 */
import type { FastifyRequest } from 'fastify';
import { AppError } from '../http/app-error.js';
import type { AuthContext } from './auth-context.js';

export function requireAuth(request: FastifyRequest): AuthContext {
  const { auth } = request;
  if (!auth) throw new AppError('unauthorized');
  return auth;
}
