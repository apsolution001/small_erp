/**
 * Platform audit trail writer (`platform_audit_log`, write-only by trigger). Every platform action
 * writes ONE row in the same transaction as its change, like `writeAudit` for organizations:
 *
 *   await app.db.transaction(async (tx) => {
 *     const payment = await insertPayment(tx, …);
 *     await writePlatformAudit(tx, platformActorOf(request, auth), {
 *       action: 'platform.payment.create', companyId, entityType: 'subscription_payment',
 *       entityId: payment.id, changes: createdFields(payment),
 *     });
 *   });
 *
 * Actions are `platform.<thing>.<verb>`. `companyId` is the organization the action was about
 * (never a tenant). Secrets are stripped from `changes` exactly as in the organization trail.
 */
import type { FastifyRequest } from 'fastify';
import type { Tx } from '../../db/client.js';
import { platformAuditLog } from '../../db/schema/index.js';
import { clientOf, withoutSecrets, type AuditClient, type AuditEvent } from '../audit/audit.js';
import type { PlatformAuthContext } from './platform-auth-context.js';

/** Who acts: a platform user (null = anonymous or a server script) and where from. */
export interface PlatformAuditActor {
  platformUserId: string | null;
  client: AuditClient;
}

export interface PlatformAuditEvent extends AuditEvent {
  /** The organization the action was about, if any. */
  companyId?: string;
}

/** The actor of a request (signed-in platform user or anonymous). */
export function platformActorOf(
  request: FastifyRequest,
  auth: PlatformAuthContext | null,
): PlatformAuditActor {
  return { platformUserId: auth?.user.id ?? null, client: clientOf(request) };
}

/** Inserts ONE platform audit row in `tx` (a platform transaction, never `withTenant`). */
export async function writePlatformAudit(
  tx: Tx,
  actor: PlatformAuditActor,
  event: PlatformAuditEvent,
): Promise<void> {
  const changes = event.changes ? (withoutSecrets(event.changes) as Record<string, unknown>) : null;
  await tx.insert(platformAuditLog).values({
    platformUserId: actor.platformUserId,
    companyId: event.companyId ?? null,
    action: event.action,
    entityType: event.entityType ?? null,
    entityId: event.entityId ?? null,
    changes,
    outcome: event.outcome ?? 'success',
    ip: actor.client.ip,
    userAgent: actor.client.userAgent,
    requestId: actor.client.requestId,
  });
}
