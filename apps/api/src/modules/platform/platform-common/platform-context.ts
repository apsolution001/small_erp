/**
 * What every master admin service function receives: the database (the API's own connection, never
 * `withTenant` for platform tables), ONE instant for the whole request (so a status, today's India
 * date and the audit row never disagree across midnight), and the acting platform user.
 */
import { indiaToday } from '@erp/shared';
import type { FastifyRequest } from 'fastify';
import { platformActorOf, type PlatformAuditActor } from '../../../core/platform/platform-audit.js';
import { requirePlatformUser } from '../../../core/platform/platform-guard.js';
import type { Db } from '../../../db/client.js';

export interface PlatformServiceContext {
  db: Db;
  /** The instant of the request. */
  now: Date;
  /** Today in India at `now` (`YYYY-MM-DD`). */
  today: string;
  /** The signed-in platform user. */
  platformUserId: string;
  /** Who acts, for `writePlatformAudit`. */
  actor: PlatformAuditActor;
}

/** The context of a platform route handler (`config.access: 'platform'` already enforced). */
export function platformContext(
  request: FastifyRequest,
  clock: () => Date,
): PlatformServiceContext {
  const auth = requirePlatformUser(request);
  const now = clock();
  return {
    db: request.server.db,
    now,
    today: indiaToday(now),
    platformUserId: auth.user.id,
    actor: platformActorOf(request, auth),
  };
}
