/**
 * More permissions on top of a route's `config.access` (which holds one key). Called from a route
 * `preParsing` hook, i.e. after the access hook and still before the body is read, it answers
 * like the access hook: 403 `forbidden` plus an audit row (outcome `denied`, action = the first
 * missing permission).
 */
import type { PermissionKey } from '@erp/shared';
import type { FastifyRequest } from 'fastify';
import { writeAudit } from '../audit/audit.js';
import { hasPermission } from '../auth/auth-context.js';
import { requireAuth } from '../auth/guard.js';
import { AppError } from '../http/app-error.js';
import { scopeOf } from '../tenant/request-scope.js';
import { withTenant } from '../tenant/with-tenant.js';

export async function requireAlso(
  request: FastifyRequest,
  permissions: readonly PermissionKey[],
): Promise<void> {
  const auth = requireAuth(request);
  const missing = permissions.find((permission) => !hasPermission(auth, permission));
  if (missing === undefined) return;
  const scope = scopeOf(request);
  try {
    await withTenant(request.server.db, scope.companyId, (t) =>
      writeAudit(t.tx, scope, {
        action: missing,
        outcome: 'denied',
        changes: { method: request.method, route: request.routeOptions.url ?? request.url },
      }),
    );
  } catch (error) {
    // The 403 still goes out; a lost audit row is an incident for the logs, not for the user.
    request.log.error(
      { err: error, permission: missing },
      'audit: could not record a denied request',
    );
  }
  throw new AppError('forbidden');
}
