/**
 * Audit trail writer (estate Audit trail rule). Call it INSIDE the transaction of the change, so
 * the change and its audit row commit or roll back together:
 *
 *   await withTenant(db, scope.companyId, async (t) => {
 *     const updated = await updateUom(t, …);
 *     await writeAudit(t.tx, scope, {
 *       action: 'masters.uom.update', entityType: 'uom', entityId: updated.id,
 *       changes: changedFields(before, after),
 *     });
 *   });
 *
 * Rows are write-only in the database (trigger + grants, migration 0003). Secrets never get in:
 * any key that looks like a password, hash, token or secret is removed from `changes`, at any
 * depth, before the insert.
 */
import { createHash } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import type { Tx } from '../../db/client.js';
import { auditLog, type AuditOutcome } from '../../db/schema/index.js';

/** Where a request came from (copied onto every audit row it writes). */
export interface AuditClient {
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
}

/** Who acts: the company (null = no company), the user (null = anonymous / platform owner). */
export interface AuditActor {
  companyId: string | null;
  userId: string | null;
  client: AuditClient;
}

export interface AuditEvent {
  /** `<area>.<thing>.<verb>`, e.g. `masters.uom.create`, `auth.login.failed`. */
  action: string;
  /** Default `success`. */
  outcome?: AuditOutcome;
  entityType?: string;
  entityId?: string;
  changes?: Record<string, unknown> | null;
}

const IP_MAX = 100;
const USER_AGENT_MAX = 1000;
const SECRET_KEY = /pass(word)?|hash|token|secret/i;

/** The client details of a request, trimmed to safe lengths. */
export function clientOf(request: FastifyRequest): AuditClient {
  const userAgent = request.headers['user-agent'];
  return {
    ip: request.ip.slice(0, IP_MAX),
    userAgent: typeof userAgent === 'string' ? userAgent.slice(0, USER_AGENT_MAX) : null,
    requestId: request.id,
  };
}

/** A deep copy of `value` without any key that could hold a secret. */
export function withoutSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutSecrets);
  if (value instanceof Date) return value.toISOString();
  if (typeof value !== 'object' || value === null) return value;
  const clean: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) {
    if (SECRET_KEY.test(key)) continue;
    clean[key] = withoutSecrets(inner);
  }
  return clean;
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => sameValue(item, b[index]));
  }
  return a === b;
}

/**
 * `{ field: { from, to } }` for every field of `after` whose value differs from `before`; null when
 * nothing changed. Compare plain values (strings, numbers, booleans, dates, arrays of those).
 */
export function changedFields(
  before: object,
  after: object,
): Record<string, { from: unknown; to: unknown }> | null {
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  const previous = before as Record<string, unknown>;
  for (const [key, to] of Object.entries(after)) {
    if (to === undefined) continue;
    const from = previous[key];
    if (!sameValue(from, to)) changes[key] = { from, to };
  }
  return Object.keys(changes).length > 0 ? changes : null;
}

/** `{ field: { to } }` for a created record (its first values). */
export function createdFields(after: object): Record<string, { to: unknown }> {
  const fields: Record<string, { to: unknown }> = {};
  for (const [key, to] of Object.entries(after) as [string, unknown][]) fields[key] = { to };
  return fields;
}

/**
 * SHA-256 of a normalised email. Every refused login records it (`loginAttemptChanges`), so
 * attempts on one address can be matched even on old rows, which kept only this fingerprint.
 */
export function emailFingerprint(email: string): string {
  return createHash('sha256').update(email.trim().toLowerCase()).digest('hex');
}

/** Longest email kept on a refused-login row (RFC 5321 path limit; the login schema caps 254). */
export const LOGIN_EMAIL_MAX = 320;

/**
 * `changes` of a refused login (organization `auth.login.failed` / `auth.lockout.engaged`, and the
 * team's `platform.auth.*` equivalents): the reason, the email AS TYPED (trimmed, at most 320
 * characters) and its SHA-256 fingerprint.
 *
 * Owner decision 2026-12-16 (master admin login audit shows the typed email, accepted risk): the
 * typed text is kept even when it matches no account, so a password typed into the email box by
 * mistake is stored too. Rows written before this change carry only `emailSha256`.
 */
export function loginAttemptChanges(
  reason: string,
  email: string,
): { reason: string; email: string; emailSha256: string } {
  return {
    reason,
    email: email.trim().slice(0, LOGIN_EMAIL_MAX),
    emailSha256: emailFingerprint(email),
  };
}

/** Inserts ONE audit row in `tx` (a tenant transaction for `actor.companyId`). */
export async function writeAudit(tx: Tx, actor: AuditActor, event: AuditEvent): Promise<void> {
  const changes = event.changes ? (withoutSecrets(event.changes) as Record<string, unknown>) : null;
  await tx.insert(auditLog).values({
    companyId: actor.companyId,
    userId: actor.userId,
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
