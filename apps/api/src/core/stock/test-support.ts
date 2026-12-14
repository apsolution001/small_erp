/**
 * Test helpers for the stock engine and for every stock-moving document's tests: seeds a UOM,
 * items and warehouses straight into a company (no HTTP), and checks the ledger = balance rule.
 * No test framework imports.
 *
 *   const kg = await seedUom(db, company, userId, 'KG');
 *   const rod = await seedItem(db, company, userId, { code: 'ITEM-0001', name: 'Steel Rod', uomId: kg });
 */
import { sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import { bins, items, uoms, warehouses } from '../../db/schema/index.js';
import { withTenant } from '../tenant/with-tenant.js';

export interface SeedActor {
  companyId: string;
  userId: string;
}

export async function seedUom(db: Db, actor: SeedActor, code: string): Promise<string> {
  return withTenant(db, actor.companyId, async (t) => {
    const [row] = await t.tx
      .insert(uoms)
      .values({
        companyId: t.companyId,
        code,
        name: code,
        decimals: 3,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .returning({ id: uoms.id });
    if (!row) throw new Error('UOM not created');
    return row.id;
  });
}

export async function seedItem(
  db: Db,
  actor: SeedActor,
  input: { code: string; name: string; uomId: string; isActive?: boolean },
): Promise<string> {
  return withTenant(db, actor.companyId, async (t) => {
    const [row] = await t.tx
      .insert(items)
      .values({
        companyId: t.companyId,
        code: input.code,
        name: input.name,
        itemType: 'RM',
        uomId: input.uomId,
        gstRate: '18',
        isActive: input.isActive ?? true,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .returning({ id: items.id });
    if (!row) throw new Error('Item not created');
    return row.id;
  });
}

export async function seedWarehouse(
  db: Db,
  actor: SeedActor,
  input: { code: string; name: string; isActive?: boolean; usesBins?: boolean },
): Promise<string> {
  return withTenant(db, actor.companyId, async (t) => {
    const [row] = await t.tx
      .insert(warehouses)
      .values({
        companyId: t.companyId,
        code: input.code,
        name: input.name,
        isActive: input.isActive ?? true,
        usesBins: input.usesBins ?? false,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .returning({ id: warehouses.id });
    if (!row) throw new Error('Warehouse not created');
    return row.id;
  });
}

export async function seedBin(
  db: Db,
  actor: SeedActor,
  input: { warehouseId: string; code: string; isActive?: boolean },
): Promise<string> {
  return withTenant(db, actor.companyId, async (t) => {
    const [row] = await t.tx
      .insert(bins)
      .values({
        companyId: t.companyId,
        warehouseId: input.warehouseId,
        code: input.code,
        name: `Bin ${input.code}`,
        isActive: input.isActive ?? true,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .returning({ id: bins.id });
    if (!row) throw new Error('Bin not created');
    return row.id;
  });
}

/**
 * Item + warehouse (+ bin) keys of the company whose balance differs from its ledger sum (must always be
 * empty: the balance table may never drift from the ledger).
 */
export async function balanceDrift(
  db: Db,
  companyId: string,
): Promise<{ item_id: string; warehouse_id: string; balance: string; ledger: string }[]> {
  return withTenant(db, companyId, (t) =>
    t.tx.execute<{ item_id: string; warehouse_id: string; balance: string; ledger: string }>(sql`
      select coalesce(b.item_id, l.item_id) as item_id,
             coalesce(b.warehouse_id, l.warehouse_id) as warehouse_id,
             coalesce(b.qty, 0)::text as balance,
             coalesce(l.qty, 0)::text as ledger
        from (select item_id, warehouse_id, bin_id, qty
                from stock_balances where company_id = ${companyId}) b
        full join (select item_id, warehouse_id, bin_id, sum(qty_in - qty_out) as qty
                     from stock_ledger where company_id = ${companyId}
                    group by item_id, warehouse_id, bin_id) l
          on l.item_id = b.item_id and l.warehouse_id = b.warehouse_id
         and l.bin_id is not distinct from b.bin_id
       where coalesce(b.qty, 0) <> coalesce(l.qty, 0)`),
  );
}
