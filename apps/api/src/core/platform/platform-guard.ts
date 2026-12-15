/**
 * The platform guard.
 *
 * - `checkPlatformAccess(access, auth)`: what the ONE access hook (core/permissions/access.plugin.ts)
 *   enforces on routes declaring `config.access: 'platform'` or `'platform-session'`:
 *     'platform-session'  a platform session, even while a password change is pending
 *                         (`me`, change password)
 *     'platform'          a platform session with no pending password change (every other
 *                         platform route)
 * - `requirePlatformUser(request)`: the typed, non-null `request.platformAuth` inside a handler.
 *   It enforces nothing new (the hook already did before the body was read); on a route without a
 *   platform access it answers 401, as a safety net.
 *
 *   routes.get(url('/platform/organizations'), { config: { access: 'platform' }, … },
 *     (request) => listOrganizations(app.db, requirePlatformUser(request), request.query));
 */
import type { FastifyRequest } from 'fastify';
import { AppError } from '../http/app-error.js';
import type { PlatformAuthContext } from './platform-auth-context.js';

export type PlatformRouteAccess = 'platform' | 'platform-session';

export function isPlatformAccess(value: unknown): value is PlatformRouteAccess {
  return value === 'platform' || value === 'platform-session';
}

export function checkPlatformAccess(
  access: PlatformRouteAccess,
  auth: PlatformAuthContext | null,
): void {
  if (!auth) throw new AppError('unauthorized');
  if (access === 'platform' && auth.user.mustChangePassword) {
    throw new AppError('password_change_required');
  }
}

export function requirePlatformUser(request: FastifyRequest): PlatformAuthContext {
  const { platformAuth } = request;
  if (!platformAuth) throw new AppError('unauthorized');
  return platformAuth;
}
