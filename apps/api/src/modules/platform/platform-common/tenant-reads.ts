/**
 * Reading organization-owned rows from platform code: the ONE place the master admin enters a
 * tenant, and only to read.
 *
 * Why: business tables (and `roles`, `audit_log`) have FORCE ROW LEVEL SECURITY, so even the API's
 * own (owner) connection sees no rows unless `app.company_id` is set; and reading them as the owner
 * would depend on how the database user was created (a superuser skips RLS). Running the read as
 * the tenant role bound to the one organization (`enterTenant`, core/tenant/with-tenant.ts) gives
 * the same, policy-checked answer on every setup, and can never see another organization.
 *
 * Every transaction here is READ ONLY: platform code never writes organization data.
 *
 * `readEachTenant` reads several organizations (one page of a list) in ONE transaction: it binds
 * the tenant again before each organization's reads. `app.company_id` and the role are
 * transaction-local settings, and the RLS function `app_current_company()` re-reads the setting
 * for every statement, so each read sees exactly the organization bound just before it.
 */
import type { Db } from '../../../db/client.js';
import { enterTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';

const READ_ONLY = { accessMode: 'read only' } as const;

/** Runs `read` for one organization in a read-only tenant transaction. */
export function readTenant<T>(
  db: Db,
  companyId: string,
  read: (tenant: TenantTx) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await enterTenant(tx, companyId);
    return read({ tx, companyId });
  }, READ_ONLY);
}

/** Runs `read` for each organization (duplicates once) in one read-only transaction. */
export async function readEachTenant<T>(
  db: Db,
  companyIds: readonly string[],
  read: (tenant: TenantTx) => Promise<T>,
): Promise<Map<string, T>> {
  const unique = [...new Set(companyIds)];
  if (unique.length === 0) return new Map();
  return db.transaction(async (tx) => {
    const results = new Map<string, T>();
    for (const companyId of unique) {
      await enterTenant(tx, companyId);
      results.set(companyId, await read({ tx, companyId }));
    }
    return results;
  }, READ_ONLY);
}
