/**
 * Reads every printed document shares. Read-only; every query takes a `TenantTx` and filters by
 * `t.companyId` (RLS is the second net).
 *
 * HSN is read from the item master at print time (document lines do not store it), so a document
 * printed after the item's HSN changed shows the new code.
 */
import { and, eq, inArray } from 'drizzle-orm';
import type { TenantTx } from '../../core/tenant/with-tenant.js';
import { items } from '../../db/schema/index.js';

/** HSN code per item id (items of the company only; no HSN → null). */
export async function findItemHsnCodes(
  t: TenantTx,
  itemIds: readonly string[],
): Promise<ReadonlyMap<string, string | null>> {
  const unique = [...new Set(itemIds)];
  if (unique.length === 0) return new Map();
  const rows = await t.tx
    .select({ id: items.id, hsnCode: items.hsnCode })
    .from(items)
    .where(and(eq(items.companyId, t.companyId), inArray(items.id, unique)));
  return new Map(rows.map((row) => [row.id, row.hsnCode]));
}
