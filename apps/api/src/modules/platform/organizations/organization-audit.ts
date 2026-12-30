/**
 * The platform audit trail of one organization (`platform_audit_log` rows whose `company_id` is
 * that organization), newest first, with a one-line summary a person can read. Platform table,
 * read on the API's own connection (the tenant role has no rights on it).
 *
 * `summarize` reads the `changes` this module's own writers store (payments.service.ts,
 * organizations.service.ts, organization-auto-renewal.ts, organization-users.service.ts); an unknown action or shape gives a null summary, never an error.
 */
import {
  SUBSCRIPTION_PAYMENT_KINDS,
  type PlatformAuditListResponse,
  type PlatformAuditRow,
} from '@erp/shared';
import { count, desc, eq } from 'drizzle-orm';
import type { Db } from '../../../db/client.js';
import { platformAuditLog, platformUsers } from '../../../db/schema/index.js';

/** The `side` value (as text) of one field of a `changes` object; null when absent or not text. */
export function changed(
  changes: Record<string, unknown> | null,
  key: string,
  side: 'from' | 'to' = 'to',
): string | null {
  const entry = changes?.[key];
  if (typeof entry !== 'object' || entry === null || !(side in entry)) return null;
  const value: unknown = (entry as Record<string, unknown>)[side];
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  return null;
}

function kindLabel(kind: string | null): string {
  return kind !== null && Object.hasOwn(SUBSCRIPTION_PAYMENT_KINDS, kind)
    ? SUBSCRIPTION_PAYMENT_KINDS[kind as keyof typeof SUBSCRIPTION_PAYMENT_KINDS]
    : 'Payment';
}

/** "Name (email)" of the user an action was about. */
export function userLabel(changes: Record<string, unknown> | null): string {
  return `${changed(changes, 'name') ?? '?'} (${changed(changes, 'email') ?? '?'})`;
}

/** One readable line for an audit row; null when the action has none. */
export function summarize(action: string, changes: Record<string, unknown> | null): string | null {
  const reason = changed(changes, 'reason');
  const number = changed(changes, 'number');
  switch (action) {
    case 'platform.organization.suspend':
      return `Suspended: ${reason ?? ''}`.trim();
    case 'platform.organization.unsuspend':
      return 'Unsuspended';
    case 'platform.organization.create': {
      const seats = changed(changes, 'seats');
      const users = seats === '1' ? '1 user' : `${seats ?? '?'} users`;
      return `Created by Cipherverse: free until ${changed(changes, 'freeUntil') ?? '?'}, ${users}, admin ${changed(changes, 'adminEmail') ?? '?'}`;
    }
    case 'platform.organization.extend': {
      const period = changed(changes, 'trialKind') === 'FREE' ? 'Free period' : 'Trial';
      const range = `${period} extended from ${changed(changes, 'trialEndsOn', 'from') ?? '?'} to ${changed(changes, 'trialEndsOn') ?? '?'}`;
      return reason === null ? range : `${range}: ${reason}`;
    }
    case 'platform.auto_renewal.cancel':
      return reason === 'suspended'
        ? 'Auto-renewal turned off (organization suspended)'
        : 'Auto-renewal turned off';
    case 'platform.organization.seats':
      return `Users changed from ${changed(changes, 'seats', 'from') ?? '?'} to ${changed(changes, 'seats') ?? '?'}`;
    case 'platform.organization_user.deactivate':
      return `User deactivated: ${userLabel(changes)}`;
    case 'platform.organization_user.activate':
      return `User activated: ${userLabel(changes)}`;
    case 'platform.organization_user.logout':
      return `User logged out everywhere: ${userLabel(changes)}`;
    case 'platform.organization_user.reset_password':
      return `Password reset: ${userLabel(changes)}`;
    case 'platform.payment.create': {
      const amount = changed(changes, 'amount');
      return `${kindLabel(changed(changes, 'kind'))} payment ${number ?? ''} recorded: ₹${amount ?? '?'}`;
    }
    case 'platform.payment.cancel':
      return `Payment ${number ?? ''} cancelled: ${reason ?? ''}`.trim();
    default:
      return null;
  }
}

/** One page of the organization's platform audit trail, newest first. */
export async function listOrganizationAudit(
  db: Db,
  companyId: string,
  page: { page: number; pageSize: number },
): Promise<PlatformAuditListResponse> {
  const rows = await db
    .select({
      id: platformAuditLog.id,
      createdAt: platformAuditLog.createdAt,
      actorName: platformUsers.name,
      action: platformAuditLog.action,
      changes: platformAuditLog.changes,
      entityType: platformAuditLog.entityType,
      entityId: platformAuditLog.entityId,
      outcome: platformAuditLog.outcome,
    })
    .from(platformAuditLog)
    .leftJoin(platformUsers, eq(platformUsers.id, platformAuditLog.platformUserId))
    .where(eq(platformAuditLog.companyId, companyId))
    .orderBy(desc(platformAuditLog.createdAt), desc(platformAuditLog.id))
    .limit(page.pageSize)
    .offset((page.page - 1) * page.pageSize);
  const [counted] = await db
    .select({ n: count() })
    .from(platformAuditLog)
    .where(eq(platformAuditLog.companyId, companyId));
  const items: PlatformAuditRow[] = rows.map((row) => ({
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    actorName: row.actorName,
    action: row.action,
    summary: summarize(row.action, row.changes),
    entityType: row.entityType,
    entityId: row.entityId,
    outcome: row.outcome,
  }));
  return { items, total: counted?.n ?? 0, page: page.page, pageSize: page.pageSize };
}
