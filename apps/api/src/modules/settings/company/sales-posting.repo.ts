/**
 * The sales posting settings (contract `settings/sales-posting.ts`): two columns of the company
 * row. `companies` is a GLOBAL table (no RLS, multi-tenant-rules skill), so every query filters by
 * `id = t.companyId` (the session's company).
 *
 * The quotation and sales order services read them here, INSIDE the transaction that saves the
 * document: never from the request or the session, which may be older than the last settings save.
 */
import type { SalesPosting } from '@erp/shared';
import { eq } from 'drizzle-orm';
import { companies } from '../../../db/schema/index.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';

const postingColumns = {
  quotationPostingRequired: companies.quotationPostingRequired,
  salesOrderPostingRequired: companies.salesOrderPostingRequired,
};

/** The session company's settings. `forUpdate` locks the company row until the transaction ends. */
export async function findSalesPosting(
  t: TenantTx,
  options: { forUpdate?: boolean } = {},
): Promise<SalesPosting> {
  const query = t.tx.select(postingColumns).from(companies).where(eq(companies.id, t.companyId));
  const [row] = options.forUpdate === true ? await query.for('update') : await query;
  // The session guarantees the company exists, and the columns are NOT NULL.
  if (!row) throw new Error(`Company ${t.companyId} of the session is missing`);
  return row;
}

/** Writes both settings; `updated_at` moves (schema `$onUpdate`). */
export async function updateSalesPosting(t: TenantTx, values: SalesPosting): Promise<SalesPosting> {
  const [row] = await t.tx
    .update(companies)
    .set({
      quotationPostingRequired: values.quotationPostingRequired,
      salesOrderPostingRequired: values.salesOrderPostingRequired,
    })
    .where(eq(companies.id, t.companyId))
    .returning(postingColumns);
  if (!row) throw new Error(`Company ${t.companyId} vanished inside its own transaction`);
  return row;
}
