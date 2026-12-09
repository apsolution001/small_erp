/**
 * The tenant boundary of every company-data query (multi-tenant-rules skill, "How it is
 * implemented").
 *
 *   await withTenant(app.db, companyId, async (t) => {
 *     const rows = await t.tx.select().from(uoms).where(eq(uoms.companyId, t.companyId));
 *   });
 *
 * In ONE transaction it sets
 * - `app.company_id` = the session's company, read by every RLS policy (`app_current_company()`);
 * - `role` = `small_erp_app`, a role without superuser or BYPASSRLS rights, so the policies apply
 *   even though the API connects as the database owner (owners and superusers skip RLS).
 * Both are transaction-local (`is_local = true`): they end with the transaction, so a pooled
 * connection never carries one company's setting into another request.
 *
 * Repos still filter by `t.companyId` explicitly; RLS is the second safety net, not the only one.
 * `company_id` comes only from the session (`scopeOf(request).companyId`), never the request.
 */
import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../../db/client.js';

/** The database role tenant transactions run as (created by migration 0001). */
export const TENANT_DB_ROLE = 'small_erp_app';

/** A transaction bound to one company. Repos take this, so they cannot run outside a tenant. */
export interface TenantTx {
  readonly tx: Tx;
  readonly companyId: string;
}

/**
 * Binds an open transaction to `companyId` (null = no company: only anonymous audit rows can be
 * written, every company table reads as empty).
 */
export async function enterTenant(tx: Tx, companyId: string | null): Promise<void> {
  await tx.execute(
    sql`select set_config('app.company_id', ${companyId ?? ''}, true), set_config('role', ${TENANT_DB_ROLE}, true)`,
  );
}

/** Runs `work` in a new transaction bound to `companyId`. Rolls back if `work` throws. */
export function withTenant<T>(
  db: Db,
  companyId: string,
  work: (tenant: TenantTx) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await enterTenant(tx, companyId);
    return work({ tx, companyId });
  });
}

/**
 * A transaction with the tenant role but NO company: used only to write audit rows of events that
 * belong to no company (a login attempt for an unknown email).
 */
export function withoutTenant<T>(db: Db, work: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await enterTenant(tx, null);
    return work(tx);
  });
}

/**
 * Binds an open transaction to the company of `userId` (read from the global `user` table in the
 * same statement). Returns that company id, or null when the user does not exist.
 */
export async function enterTenantOfUser(tx: Tx, userId: string): Promise<string | null> {
  const rows = await tx.execute<{ company_id: string | null }>(
    sql`select set_config('app.company_id', coalesce((select company_id::text from "user" where id = ${userId}), ''), true) as company_id, set_config('role', ${TENANT_DB_ROLE}, true)`,
  );
  const companyId = rows[0]?.company_id ?? '';
  return companyId === '' ? null : companyId;
}
