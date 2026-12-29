/**
 * Access control, default deny (fixes ERP review M2).
 *
 * Every route MUST declare who may call it, in `config.access`:
 *
 *   'public'                    anyone (sign-up, login, logout, health)
 *   'session'                   signed in, even while a password change is pending
 *                               (session, change password)
 *   'authenticated'             signed in with no pending password change
 *   { permission: 'masters.uom.create' }   signed in, no pending change, and the role has it
 *                                          (the Admin role has every permission)
 *   'platform-session'          a PLATFORM (Cipherverse team) session, even while its password
 *                               change is pending (platform me, change password)
 *   'platform'                  a platform session with no pending password change
 *
 * Platform routes (core/platform) live under `/api/platform/` only, and every route there is
 * `'public'` or a platform access: the onRoute check refuses anything else, so an organization
 * session can never open a platform route and a platform session never opens an organization one.
 * On a platform route only the platform session is resolved (`request.platformAuth`);
 * `request.auth` stays null.
 *
 * - At startup: an `onRoute` hook throws for any route without a valid `access`, so a forgotten
 *   declaration can never ship as an open route.
 * - Per request: ONE `preParsing` hook (after the rate limit, before the body is read, so an
 *   anonymous client cannot make the server parse a body or learn its schema) resolves the
 *   session and enforces, in order: session → organization suspended (403
 *   `organization_suspended`) → password-change rule → permission → expired subscription = no
 *   writes (403 `subscription_read_only`). The subscription comes with the session (same query,
 *   core/auth/auth.repo.ts `loadSessionSubjectIn`), so these checks cost no extra database work.
 * - A permission denial answers 403 `forbidden` and writes an audit row (outcome `denied`, action
 *   = the permission key).
 * - On a `'public'` route a session that cannot be resolved (database down) counts as anonymous,
 *   so health and login keep answering.
 */
import { ALL_PERMISSIONS, type PermissionKey } from '@erp/shared';
import type { FastifyPluginCallback, FastifyRequest, RouteOptions } from 'fastify';
import fp from 'fastify-plugin';
import { clientOf, writeAudit } from '../audit/audit.js';
import { hasPermission, type AuthContext } from '../auth/auth-context.js';
import { AppError } from '../http/app-error.js';
import { checkPlatformAccess, isPlatformAccess } from '../platform/platform-guard.js';
import { PLATFORM_COOKIE_PATH } from '../platform/platform-session.js';
import { withTenant } from '../tenant/with-tenant.js';

export type RouteAccess =
  | 'public'
  | 'session'
  | 'authenticated'
  | { readonly permission: PermissionKey }
  | 'platform'
  | 'platform-session';

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Who may call the route. Required on every route (see access.plugin.ts). */
    access?: RouteAccess;
    /**
     * A WRITE that stays allowed while the subscription is expired (read-only). Only on an
     * `'authenticated'` or `{ permission }` route, and only for the actions the owner approved:
     * deactivate a user and log a user out everywhere (2026-12-15, modules/settings/users),
     * close an announcement banner for oneself (2026-12-16, modules/me/announcements), and choose
     * and pay for a plan (2026-12-29, modules/settings/subscription/checkout.routes.ts). A suspended
     * organization is still refused (`checkAccess` runs first). See `checkSubscriptionWrite`.
     */
    allowWhenReadOnly?: true;
  }
}

const KNOWN_PERMISSIONS: ReadonlySet<string> = new Set(ALL_PERMISSIONS);

export function isRouteAccess(value: unknown): value is RouteAccess {
  if (value === 'public' || value === 'session' || value === 'authenticated') return true;
  if (isPlatformAccess(value)) return true;
  return (
    typeof value === 'object' &&
    value !== null &&
    'permission' in value &&
    typeof value.permission === 'string' &&
    KNOWN_PERMISSIONS.has(value.permission)
  );
}

function routeName(route: Pick<RouteOptions, 'method' | 'url'>): string {
  const method = Array.isArray(route.method) ? route.method.join(',') : route.method;
  return `${method} ${route.url}`;
}

/**
 * The accesses whose writes the expired-subscription rule refuses (`checkSubscriptionWrite`): the
 * only ones on which `allowWhenReadOnly` means anything.
 */
function isReadOnlyCheckedAccess(access: unknown): boolean {
  return (
    access === 'authenticated' ||
    (typeof access === 'object' && access !== null && 'permission' in access)
  );
}

/** Platform routes live here and only here (`/api/platform/…`). */
const PLATFORM_URL_PREFIX = `${PLATFORM_COOKIE_PATH}/`;

/**
 * Throws for a route without a valid `config.access`, a platform access outside `/api/platform/`,
 * or an organization access inside it (runs when the route is registered).
 */
export function assertRouteDeclaresAccess(route: RouteOptions): void {
  const config = route.config as { access?: unknown; allowWhenReadOnly?: unknown } | undefined;
  const access = config?.access;
  const exemption = config?.allowWhenReadOnly;
  if (exemption !== undefined && (exemption !== true || !isReadOnlyCheckedAccess(access))) {
    // Only meaningful on the two kinds of route the read-only rule refuses ('authenticated' and
    // { permission }); refuse anything else at startup so a typo or a misplaced flag can never
    // widen what an expired organization does.
    throw new Error(
      `${routeName(route)}: config.allowWhenReadOnly must be true and only on an 'authenticated' or { permission } route`,
    );
  }
  if (!isRouteAccess(access)) {
    throw new Error(
      `${routeName(route)} must declare config.access ('public' | 'session' | 'authenticated' | { permission } | 'platform' | 'platform-session') with a registered permission key`,
    );
  }
  const underPlatform = route.url.startsWith(PLATFORM_URL_PREFIX);
  if (isPlatformAccess(access) && !underPlatform) {
    throw new Error(
      `${routeName(route)}: platform access is only for routes under ${PLATFORM_URL_PREFIX}`,
    );
  }
  if (underPlatform && access !== 'public' && !isPlatformAccess(access)) {
    throw new Error(
      `${routeName(route)}: routes under ${PLATFORM_URL_PREFIX} must be 'public', 'platform' or 'platform-session'`,
    );
  }
}

/**
 * Organization access: session → password-change rule → permission. Returns the permission that
 * was denied, if any. (Platform accesses are checked by `checkPlatformAccess`.)
 */
export function checkAccess(
  access: Exclude<RouteAccess, 'platform' | 'platform-session'>,
  auth: AuthContext | null,
): PermissionKey | null {
  if (access === 'public') return null;
  if (!auth) throw new AppError('unauthorized');
  // Suspended organization: nobody may use it, not even the session / change-password routes.
  if (auth.subscription.access === 'none') throw new AppError('organization_suspended');
  if (access === 'session') return null;
  if (auth.user.mustChangePassword) throw new AppError('password_change_required');
  if (access === 'authenticated') return null;
  return hasPermission(auth, access.permission) ? null : access.permission;
}

/** Methods that only read. Every other method is a write. */
const READ_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Expired subscription (`access: 'read_only'`): every WRITE (any method other than GET / HEAD /
 * OPTIONS) on an `'authenticated'` or permission route answers 403 `subscription_read_only`.
 * Runs after `checkAccess`, so a user without the permission still gets (and audits) `forbidden`.
 *
 * Not refused, by design:
 * - reads: lists, details, reports, Excel exports and prints are all GET routes;
 * - `'public'` routes (login, logout, sign-up, health);
 * - `'session'` routes: the user's own session and change password (a forced password change must
 *   stay possible, or a user with a temporary password could never get in to view);
 * - routes that declare `config.allowWhenReadOnly: true` (only on an `'authenticated'` or permission
 *   route, checked at startup by `assertRouteDeclaresAccess`; never a path list here):
 *   - the security actions the owner approved (2026-12-15) so an expired organization can still
 *     cut a leaver's access: deactivate a user and log a user out everywhere. Reactivate and
 *     create stay blocked;
 *   - closing an announcement banner for oneself (owner 2026-12-16): a personal display choice,
 *     not business data. Every other `'authenticated'` write (dashboard layout …) stays blocked;
 *   - choosing and paying for a plan (owner 2026-12-29): billing details, quote, checkout, confirm
 *     and turning auto-renewal off. Without them an expired organization could never pay.
 * A suspended organization never gets here: `checkAccess` refuses it first, flag or not.
 * A new route that only reads must therefore use GET, the rule the API already follows.
 */
export function checkSubscriptionWrite(
  access: Exclude<RouteAccess, 'platform' | 'platform-session'>,
  auth: AuthContext | null,
  method: string,
  allowWhenReadOnly = false,
): void {
  if (!auth || access === 'public' || access === 'session') return;
  if (auth.subscription.access !== 'read_only') return;
  if (READ_METHODS.has(method.toUpperCase())) return;
  if (allowWhenReadOnly) return;
  throw new AppError('subscription_read_only');
}

const accessPlugin: FastifyPluginCallback = (app, _options, done) => {
  app.addHook('onRoute', assertRouteDeclaresAccess);

  async function auditDenied(
    request: FastifyRequest,
    auth: AuthContext,
    permission: PermissionKey,
  ): Promise<void> {
    try {
      await withTenant(app.db, auth.company.id, (t) =>
        writeAudit(
          t.tx,
          { companyId: auth.company.id, userId: auth.user.id, client: clientOf(request) },
          {
            action: permission,
            outcome: 'denied',
            changes: { method: request.method, route: request.routeOptions.url ?? request.url },
          },
        ),
      );
    } catch (error) {
      // The 403 still goes out; a lost audit row is an incident for the logs, not for the user.
      request.log.error({ err: error, permission }, 'audit: could not record a denied request');
    }
  }

  app.addHook('preParsing', async (request, _reply, payload) => {
    if (request.is404) return payload;
    const { access } = request.routeOptions.config;
    // Unreachable (the onRoute check refuses such routes), but deny rather than assume.
    if (!isRouteAccess(access)) throw new AppError('forbidden');

    if (isPlatformAccess(access)) {
      const platform = await app.resolvePlatformSession(request);
      request.platformAuth = platform.context;
      if (platform.setCookies.length > 0) request.authSetCookies = platform.setCookies;
      checkPlatformAccess(access, request.platformAuth);
      return payload;
    }

    let resolved;
    try {
      resolved = await app.resolveSession(request);
    } catch (error) {
      if (access !== 'public') throw error;
      request.log.warn(
        { err: error },
        'session lookup failed on a public route; treated as anonymous',
      );
      resolved = null;
    }
    if (resolved) {
      request.auth = resolved.context;
      if (resolved.setCookies.length > 0) request.authSetCookies = resolved.setCookies;
    }

    const denied = checkAccess(access, request.auth);
    if (denied !== null && request.auth) {
      await auditDenied(request, request.auth, denied);
      throw new AppError('forbidden');
    }
    checkSubscriptionWrite(
      access,
      request.auth,
      request.method,
      request.routeOptions.config.allowWhenReadOnly === true,
    );
    return payload;
  });

  done();
};

export default fp(accessPlugin, {
  name: 'erp-access',
  fastify: '5.x',
  dependencies: ['erp-auth', 'erp-platform-auth', 'erp-db'],
});
