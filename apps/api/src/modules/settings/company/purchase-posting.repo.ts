/**
 * The purchase posting settings (contract `settings/purchase-posting.ts`): four columns of the
 * company row. `companies` is a GLOBAL table (no RLS, multi-tenant-rules skill), so every query
 * filters by `id = t.companyId` (the session's company).
 *
 * The purchase services read them here, INSIDE the transaction that saves the document: never from
 * the request or the session, which may be older than the last settings save.
 */
import type { PurchasePosting } from '@erp/shared';
import { eq } from 'drizzle-orm';
import { companies } from '../../../db/schema/index.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';

const postingColumns = {
  purchaseOrderPostingRequired: companies.purchaseOrderPostingRequired,
  goodsReceiptPostingRequired: companies.goodsReceiptPostingRequired,
  purchaseBillPostingRequired: companies.purchaseBillPostingRequired,
  purchaseReturnPostingRequired: companies.purchaseReturnPostingRequired,
};

/** The session company's settings. `forUpdate` locks the company row until the transaction ends. */
export async function findPurchasePosting(
  t: TenantTx,
  options: { forUpdate?: boolean } = {},
): Promise<PurchasePosting> {
  const query = t.tx.select(postingColumns).from(companies).where(eq(companies.id, t.companyId));
  const [row] = options.forUpdate === true ? await query.for('update') : await query;
  // The session guarantees the company exists, and the columns are NOT NULL.
  if (!row) throw new Error(`Company ${t.companyId} of the session is missing`);
  return row;
}

/** Writes all four settings; `updated_at` moves (schema `$onUpdate`). */
export async function updatePurchasePosting(
  t: TenantTx,
  values: PurchasePosting,
): Promise<PurchasePosting> {
  const [row] = await t.tx
    .update(companies)
    .set({
      purchaseOrderPostingRequired: values.purchaseOrderPostingRequired,
      goodsReceiptPostingRequired: values.goodsReceiptPostingRequired,
      purchaseBillPostingRequired: values.purchaseBillPostingRequired,
      purchaseReturnPostingRequired: values.purchaseReturnPostingRequired,
    })
    .where(eq(companies.id, t.companyId))
    .returning(postingColumns);
  if (!row) throw new Error(`Company ${t.companyId} vanished inside its own transaction`);
  return row;
}
