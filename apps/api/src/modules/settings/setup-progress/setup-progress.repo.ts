/**
 * "Has the company done this yet?" for every getting-started step, as EXISTS checks in one query.
 * Cancelled documents don't count; opening stock counts only once posted (before that there is no
 * stock).
 */
import { and, eq, exists, ne, sql, type SQL } from 'drizzle-orm';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import {
  deliveryChallans,
  goodsReceipts,
  items,
  openingStocks,
  purchaseBills,
  purchaseOrders,
  salesInvoices,
  salesOrders,
  warehouses,
} from '../../../db/schema/index.js';

export type SetupFacts = Record<
  'warehouse' | 'item' | 'openingStock' | 'purchase' | 'sale' | 'invoice',
  boolean
>;

type DocumentTable =
  | typeof purchaseOrders
  | typeof goodsReceipts
  | typeof purchaseBills
  | typeof salesOrders
  | typeof deliveryChallans
  | typeof salesInvoices;

/** A document of the company in `table` that is not cancelled. */
function hasDocument(t: TenantTx, table: DocumentTable): SQL {
  return exists(
    t.tx
      .select({ one: sql`1` })
      .from(table)
      .where(and(eq(table.companyId, t.companyId), ne(table.status, 'CANCELLED'))),
  );
}

/** An active master of the company. */
function hasMaster(t: TenantTx, table: typeof warehouses | typeof items): SQL {
  return exists(
    t.tx
      .select({ one: sql`1` })
      .from(table)
      .where(and(eq(table.companyId, t.companyId), eq(table.isActive, true))),
  );
}

function hasPostedOpeningStock(t: TenantTx): SQL {
  return exists(
    t.tx
      .select({ one: sql`1` })
      .from(openingStocks)
      .where(and(eq(openingStocks.companyId, t.companyId), eq(openingStocks.status, 'POSTED'))),
  );
}

export async function findSetupFacts(t: TenantTx): Promise<SetupFacts> {
  const [row] = await t.tx.execute<SetupFacts>(sql`select
    ${hasMaster(t, warehouses)} as "warehouse",
    ${hasMaster(t, items)} as "item",
    ${hasPostedOpeningStock(t)} as "openingStock",
    (${hasDocument(t, purchaseOrders)} or ${hasDocument(t, goodsReceipts)}
      or ${hasDocument(t, purchaseBills)}) as "purchase",
    (${hasDocument(t, salesOrders)} or ${hasDocument(t, deliveryChallans)}
      or ${hasDocument(t, salesInvoices)}) as "sale",
    ${hasDocument(t, salesInvoices)} as "invoice"`);
  if (!row) throw new Error('The setup progress query returned no row');
  return row;
}
