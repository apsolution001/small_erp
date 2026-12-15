/**
 * Last login of an organization's users, for the master admin (owner 2026-12-15: "users, last
 * logins"). Source: the organization's audit trail (`audit_log`), which is kept forever. Sessions
 * are not used: a logout, a newer login (one device at a time) or expiry deletes the session row,
 * so it would forget logins.
 *
 * A login is an `auth.login.success` row, or `auth.signup` (signing up starts the first Admin's
 * session without a separate login row). Only the timestamp is read, never the row's details.
 * `audit_log` has FORCE RLS, so these run inside a read-only tenant transaction (tenant-reads.ts).
 */
import { and, desc, eq, inArray, max } from 'drizzle-orm';
import type { Db } from '../../../db/client.js';
import { auditLog } from '../../../db/schema/index.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { readEachTenant } from './tenant-reads.js';

const LOGIN_ACTIONS = ['auth.login.success', 'auth.signup'];

function isLogin(companyId: string) {
  return and(
    eq(auditLog.companyId, companyId),
    inArray(auditLog.action, LOGIN_ACTIONS),
    eq(auditLog.outcome, 'success'),
  );
}

/** The latest login of any user of the tenant's organization; null when none. */
export async function latestLoginOf(t: TenantTx): Promise<Date | null> {
  const [row] = await t.tx
    .select({ at: auditLog.createdAt })
    .from(auditLog)
    .where(isLogin(t.companyId))
    .orderBy(desc(auditLog.createdAt))
    .limit(1);
  return row?.at ?? null;
}

/** The latest login per user id of the tenant's organization (users who never logged in: absent). */
export async function lastLoginByUser(
  t: TenantTx,
  userIds: readonly string[],
): Promise<Map<string, Date>> {
  if (userIds.length === 0) return new Map();
  const rows = await t.tx
    .select({ userId: auditLog.userId, at: max(auditLog.createdAt) })
    .from(auditLog)
    .where(and(isLogin(t.companyId), inArray(auditLog.userId, [...userIds])))
    .groupBy(auditLog.userId);
  const result = new Map<string, Date>();
  for (const row of rows) {
    if (row.userId !== null && row.at !== null) result.set(row.userId, row.at);
  }
  return result;
}

/** The latest login of each organization (one read-only transaction for the whole page). */
export function latestLogins(
  db: Db,
  companyIds: readonly string[],
): Promise<Map<string, Date | null>> {
  return readEachTenant(db, companyIds, latestLoginOf);
}

/** `Date | null | undefined` → ISO text or null (the contract's `lastLoginAt`). */
export function isoOrNull(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}
