/**
 * The scope of a signed-in request, as services need it: the tenant (`companyId`, from the
 * session only), the acting user and the client details every audit row carries.
 *
 *   const scope = scopeOf(request);
 *   await withTenant(app.db, scope.companyId, async (t) => { …; await writeAudit(t.tx, scope, …) });
 */
import type { FastifyRequest } from 'fastify';
import type { Db } from '../../db/client.js';
import { clientOf, type AuditActor } from '../audit/audit.js';
import { requireAuth } from '../auth/guard.js';

export interface RequestScope extends AuditActor {
  companyId: string;
  userId: string;
  /** The acting user has the Admin role. */
  isAdmin: boolean;
}

/** What every feature service function receives: the database and the request scope. */
export interface ServiceContext {
  db: Db;
  scope: RequestScope;
}

export function scopeOf(request: FastifyRequest): RequestScope {
  const auth = requireAuth(request);
  return {
    companyId: auth.company.id,
    userId: auth.user.id,
    isAdmin: auth.role.isAdmin,
    client: clientOf(request),
  };
}

/** `{ db, scope }` for a service call from a route handler. */
export function serviceContext(request: FastifyRequest): ServiceContext {
  return { db: request.server.db, scope: scopeOf(request) };
}
