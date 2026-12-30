/**
 * The email alert settings (contract `settings/email-alerts.ts`): a column of the company row.
 * `companies` is a GLOBAL table (no RLS), so every query filters by `id = t.companyId`.
 */
import type { EmailAlerts } from '@erp/shared';
import { eq } from 'drizzle-orm';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { companies } from '../../../db/schema/index.js';

const alertColumns = { lowStockEmail: companies.lowStockEmailEnabled };

/** `forUpdate` locks the company row until the transaction ends. */
export async function findEmailAlerts(
  t: TenantTx,
  options: { forUpdate?: boolean } = {},
): Promise<EmailAlerts> {
  const query = t.tx.select(alertColumns).from(companies).where(eq(companies.id, t.companyId));
  const [row] = options.forUpdate === true ? await query.for('update') : await query;
  if (!row) throw new Error(`Company ${t.companyId} is missing`);
  return row;
}

export async function updateEmailAlerts(t: TenantTx, values: EmailAlerts): Promise<EmailAlerts> {
  const [row] = await t.tx
    .update(companies)
    .set({ lowStockEmailEnabled: values.lowStockEmail })
    .where(eq(companies.id, t.companyId))
    .returning(alertColumns);
  if (!row) throw new Error(`Company ${t.companyId} vanished inside its own transaction`);
  return row;
}
