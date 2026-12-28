/**
 * What already uses an item, for the rules that depend on it. Each check runs while its caller
 * holds a row `FOR UPDATE`, and new use takes a conflicting lock on that row first, so the use is
 * either committed and seen here, or waits until the caller's transaction ends:
 * - `itemIsUsed` (main unit fixed): the ITEM row. A document save locks its items `FOR KEY SHARE`
 *   before it reads their unit (`core/masters/item-unit-lock.ts`);
 * - `mainUnitIsUsed` (decimals not lowered): the UNIT row. The same save locks the main units too;
 * - `itemHasStock` (no deactivation while in stock): the ITEM row. A posting locks its items
 *   `FOR SHARE` before it checks that they are active. A cancel does not check that, so it can still
 *   put stock back on an inactive item later (see `reverseStock`).
 */
import { and, eq, gt, sql, type SQL } from 'drizzle-orm';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import {
  deliveryChallanLines,
  goodsReceiptLines,
  items,
  openingStockLines,
  productionEntryLines,
  productionTemplateLines,
  purchaseBillLines,
  purchaseOrderLines,
  purchaseReturnLines,
  quotationLines,
  salesInvoiceLines,
  salesOrderLines,
  salesReturnLines,
  stockAdjustmentLines,
  stockBalances,
  stockLedger,
  stockTransferLines,
} from '../../../db/schema/index.js';

/**
 * Every table that holds a quantity of an item in its main unit; the line table of a new document
 * must be added here. Stock first: the likeliest hit, and the check stops at the first one.
 */
const QUANTITY_TABLES = [
  stockLedger,
  stockBalances,
  goodsReceiptLines,
  deliveryChallanLines,
  purchaseOrderLines,
  salesOrderLines,
  quotationLines,
  productionEntryLines,
  productionTemplateLines,
  purchaseBillLines,
  salesInvoiceLines,
  purchaseReturnLines,
  salesReturnLines,
  openingStockLines,
  stockAdjustmentLines,
  stockTransferLines,
] as const;

/** Company-scoped "any of the quantity tables has this item". `item` is an id or the items.id column. */
function usedAnywhere(t: TenantTx, item: string | typeof items.id): SQL {
  const uses = QUANTITY_TABLES.map(
    (table) =>
      sql`exists (select 1 from ${table} where ${table.companyId} = ${t.companyId} and ${table.itemId} = ${item})`,
  );
  return sql`(${sql.join(uses, sql` or `)})`;
}

/** True once the item is on a document line (drafts too), a production template or a stock row. */
export async function itemIsUsed(t: TenantTx, id: string): Promise<boolean> {
  const [row] = await t.tx.execute<{ used: boolean }>(sql`select ${usedAnywhere(t, id)} as used`);
  return row?.used ?? false;
}

/**
 * True once an item whose MAIN unit this is has been used (`itemIsUsed`). Drafts count, because not
 * every document checks the decimals again when it is posted: opening stock, adjustment, transfer,
 * production and the returns do; a goods receipt and a delivery challan do not. An item that only
 * has it as its second unit does not count, because quantities are always kept in the main unit.
 */
export async function mainUnitIsUsed(t: TenantTx, uomId: string): Promise<boolean> {
  const [row] = await t.tx
    .select({ id: items.id })
    .from(items)
    .where(and(eq(items.companyId, t.companyId), eq(items.uomId, uomId), usedAnywhere(t, items.id)))
    .limit(1);
  return row !== undefined;
}

/** True when any warehouse holds stock of the item (balances are never negative). */
export async function itemHasStock(t: TenantTx, id: string): Promise<boolean> {
  const [row] = await t.tx
    .select({ id: stockBalances.itemId })
    .from(stockBalances)
    .where(
      and(
        eq(stockBalances.companyId, t.companyId),
        eq(stockBalances.itemId, id),
        gt(stockBalances.qty, '0'),
      ),
    )
    .limit(1);
  return row !== undefined;
}
