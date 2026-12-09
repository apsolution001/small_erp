/**
 * SQL of the core stock service. Only `stock.service.ts` calls these; features never write
 * `stock_ledger` or `stock_balances` themselves (stock-movement skill).
 *
 * Every query runs in the caller's tenant transaction and filters by `t.companyId` (RLS is the
 * second safety net).
 */
import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { items, stockBalances, stockLedger, uoms, warehouses } from '../../db/schema/index.js';
import type { TenantTx } from '../tenant/with-tenant.js';

/** An item + warehouse pair; ids are lower-case so string order = Postgres uuid order. */
export interface StockKey {
  itemId: string;
  warehouseId: string;
}

export interface ItemRef {
  id: string;
  code: string;
  name: string;
  uom: string;
  isActive: boolean;
}

export interface WarehouseRef {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
}

/** The net remaining effect of a document per item + warehouse + line + date. */
export interface DocumentNetRow {
  itemId: string;
  warehouseId: string;
  documentLineId: string | null;
  postingDate: string;
  /** Signed: qty_in − qty_out (`numeric` text). Rows that net to zero are left out. */
  net: string;
}

export interface NewLedgerRow {
  itemId: string;
  warehouseId: string;
  qtyIn: string;
  qtyOut: string;
  documentLineId: string | null;
  postingDate: string;
}

export interface BalanceDelta extends StockKey {
  /** Signed `numeric` text added to the balance. */
  delta: string;
}

export function stockKeyOf(itemId: string, warehouseId: string): string {
  return `${itemId}|${warehouseId}`;
}

function keyTuples(keys: readonly StockKey[]): SQL {
  return sql.join(
    keys.map((k) => sql`(${k.itemId}::uuid, ${k.warehouseId}::uuid)`),
    sql`, `,
  );
}

/**
 * Serialises every stock call for ONE document (transaction-scoped advisory lock): two saves or
 * cancels of the same document cannot both read its old ledger rows and reverse them twice. Taken
 * before any balance lock, so the lock order is always document → balances (sorted).
 */
export async function lockDocumentStock(
  t: TenantTx,
  documentType: string,
  documentId: string,
): Promise<void> {
  const lockName = `stock:${t.companyId}:${documentType}:${documentId}`;
  await t.tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${lockName}, 0))`);
}

/** The document's ledger effect that is still in place (nothing when never posted or reversed). */
export async function documentNetRows(
  t: TenantTx,
  documentType: string,
  documentId: string,
): Promise<DocumentNetRow[]> {
  const net = sql<string>`sum(${stockLedger.qtyIn} - ${stockLedger.qtyOut})::text`;
  return t.tx
    .select({
      itemId: stockLedger.itemId,
      warehouseId: stockLedger.warehouseId,
      documentLineId: stockLedger.documentLineId,
      postingDate: stockLedger.postingDate,
      net,
    })
    .from(stockLedger)
    .where(
      and(
        eq(stockLedger.companyId, t.companyId),
        eq(stockLedger.documentType, documentType),
        eq(stockLedger.documentId, documentId),
      ),
    )
    .groupBy(
      stockLedger.itemId,
      stockLedger.warehouseId,
      stockLedger.documentLineId,
      stockLedger.postingDate,
    )
    .having(sql`sum(${stockLedger.qtyIn} - ${stockLedger.qtyOut}) <> 0`)
    .orderBy(
      asc(stockLedger.itemId),
      asc(stockLedger.warehouseId),
      asc(stockLedger.documentLineId),
      asc(stockLedger.postingDate),
    );
}

/** Items of the company by id (whatever their status), with their UOM code. */
export async function loadItemRefs(
  t: TenantTx,
  ids: readonly string[],
): Promise<Map<string, ItemRef>> {
  if (ids.length === 0) return new Map();
  const rows = await t.tx
    .select({
      id: items.id,
      code: items.code,
      name: items.name,
      uom: uoms.code,
      isActive: items.isActive,
    })
    .from(items)
    .innerJoin(uoms, and(eq(uoms.id, items.uomId), eq(uoms.companyId, items.companyId)))
    .where(and(eq(items.companyId, t.companyId), inArray(items.id, [...ids])));
  return new Map(rows.map((row) => [row.id, row]));
}

/** Warehouses of the company by id (whatever their status). */
export async function loadWarehouseRefs(
  t: TenantTx,
  ids: readonly string[],
): Promise<Map<string, WarehouseRef>> {
  if (ids.length === 0) return new Map();
  const rows = await t.tx
    .select({
      id: warehouses.id,
      code: warehouses.code,
      name: warehouses.name,
      isActive: warehouses.isActive,
    })
    .from(warehouses)
    .where(and(eq(warehouses.companyId, t.companyId), inArray(warehouses.id, [...ids])));
  return new Map(rows.map((row) => [row.id, row]));
}

/**
 * Creates the missing balance rows (qty 0) and locks every row `FOR UPDATE`, both in the sorted
 * order of `keys`, so concurrent postings over overlapping items queue instead of deadlocking.
 * Returns the current qty (`numeric` text) per `stockKeyOf` key.
 */
export async function lockBalances(
  t: TenantTx,
  keys: readonly StockKey[],
): Promise<Map<string, string>> {
  if (keys.length === 0) return new Map();
  await t.tx
    .insert(stockBalances)
    .values(
      keys.map((k) => ({ companyId: t.companyId, itemId: k.itemId, warehouseId: k.warehouseId })),
    )
    .onConflictDoNothing();
  const rows = await t.tx
    .select({
      itemId: stockBalances.itemId,
      warehouseId: stockBalances.warehouseId,
      qty: stockBalances.qty,
    })
    .from(stockBalances)
    .where(
      and(
        eq(stockBalances.companyId, t.companyId),
        sql`(${stockBalances.itemId}, ${stockBalances.warehouseId}) in (${keyTuples(keys)})`,
      ),
    )
    .orderBy(asc(stockBalances.itemId), asc(stockBalances.warehouseId))
    .for('update');
  return new Map(rows.map((row) => [stockKeyOf(row.itemId, row.warehouseId), row.qty]));
}

export async function insertLedgerRows(
  t: TenantTx,
  document: { documentType: string; documentId: string; userId: string },
  rows: readonly NewLedgerRow[],
): Promise<void> {
  if (rows.length === 0) return;
  await t.tx.insert(stockLedger).values(
    rows.map((row) => ({
      companyId: t.companyId,
      itemId: row.itemId,
      warehouseId: row.warehouseId,
      qtyIn: row.qtyIn,
      qtyOut: row.qtyOut,
      documentType: document.documentType,
      documentId: document.documentId,
      documentLineId: row.documentLineId,
      postingDate: row.postingDate,
      createdBy: document.userId,
    })),
  );
}

/** Adds each delta to its (already locked) balance row. Returns the new quantities. */
export async function applyBalanceDeltas(
  t: TenantTx,
  deltas: readonly BalanceDelta[],
): Promise<Map<string, string>> {
  if (deltas.length === 0) return new Map();
  const values = sql.join(
    deltas.map((d) => sql`(${d.itemId}::uuid, ${d.warehouseId}::uuid, ${d.delta}::numeric)`),
    sql`, `,
  );
  const rows = await t.tx.execute<{ item_id: string; warehouse_id: string; qty: string }>(sql`
    update ${stockBalances} as b
       set qty = b.qty + v.delta, updated_at = now()
      from (values ${values}) as v(item_id, warehouse_id, delta)
     where b.company_id = ${t.companyId}
       and b.item_id = v.item_id
       and b.warehouse_id = v.warehouse_id
    returning b.item_id, b.warehouse_id, b.qty::text as qty`);
  return new Map(rows.map((row) => [stockKeyOf(row.item_id, row.warehouse_id), row.qty]));
}

/** Stock on hand of an item in one warehouse, or across all warehouses (`numeric` text). */
export async function sumBalance(
  t: TenantTx,
  filter: { itemId: string; warehouseId?: string | undefined },
): Promise<string> {
  const conditions = [
    eq(stockBalances.companyId, t.companyId),
    eq(stockBalances.itemId, filter.itemId),
  ];
  if (filter.warehouseId !== undefined) {
    conditions.push(eq(stockBalances.warehouseId, filter.warehouseId));
  }
  const [row] = await t.tx
    .select({ qty: sql<string>`coalesce(sum(${stockBalances.qty}), 0)::numeric(15,3)::text` })
    .from(stockBalances)
    .where(and(...conditions));
  return row?.qty ?? '0.000';
}
