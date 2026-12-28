/**
 * SQL of the core stock service. Only `stock.service.ts` calls these; features never write
 * `stock_ledger` or `stock_balances` themselves (stock-movement skill).
 *
 * Every query runs in the caller's tenant transaction and filters by `t.companyId` (RLS is the
 * second safety net).
 *
 * Stock is kept per item + warehouse + bin. The bin is NULL in a warehouse without bins; the
 * balance key treats NULL as one value (`stock_balances_key_uq` is NULLS NOT DISTINCT), and the
 * key matches below compare bins with `is not distinct from` semantics (NULL = NULL).
 */
import { and, asc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import {
  bins,
  items,
  stockBalances,
  stockLedger,
  uoms,
  warehouses,
} from '../../db/schema/index.js';
import type { TenantTx } from '../tenant/with-tenant.js';

/** An item + warehouse + bin; ids are lower-case so string order = Postgres uuid order. */
export interface StockKey {
  itemId: string;
  warehouseId: string;
  /** Null in a warehouse without bins. */
  binId: string | null;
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
  usesBins: boolean;
}

export interface BinRef {
  id: string;
  warehouseId: string;
  code: string;
  name: string;
  isActive: boolean;
}

/** The net remaining effect of a document per item + warehouse + bin + line + date. */
export interface DocumentNetRow {
  itemId: string;
  warehouseId: string;
  binId: string | null;
  documentLineId: string | null;
  postingDate: string;
  /** Signed: qty_in − qty_out (`numeric` text). Rows that net to zero are left out. */
  net: string;
}

export interface NewLedgerRow {
  itemId: string;
  warehouseId: string;
  binId: string | null;
  qtyIn: string;
  qtyOut: string;
  documentLineId: string | null;
  postingDate: string;
}

export interface BalanceDelta extends StockKey {
  /** Signed `numeric` text added to the balance. */
  delta: string;
}

/** Stands in for "no bin" where a NULL can't be compared (`IN` lists, map keys). */
const NO_BIN = '00000000-0000-0000-0000-000000000000';

/**
 * Map key of a stock key. "No bin" sorts before every bin, the same order as `bin_id NULLS FIRST`.
 */
export function stockKeyOf(itemId: string, warehouseId: string, binId: string | null): string {
  return `${itemId}|${warehouseId}|${binId ?? ''}`;
}

function keyTuples(keys: readonly StockKey[]): SQL {
  return sql.join(
    keys.map((k) => sql`(${k.itemId}::uuid, ${k.warehouseId}::uuid, ${k.binId ?? NO_BIN}::uuid)`),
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

/**
 * Serialises postings per company + item + WAREHOUSE (transaction-scoped advisory locks, in hash
 * order so every transaction takes them in the same order). Balance rows are per bin, so this keeps
 * what one row per item + warehouse gave before bins: rules over a whole item + warehouse (the
 * opening-stock "first and only once" rule) see every other posting of it finished or not begun.
 * Taken after the document lock and before the balance locks.
 */
export async function lockItemWarehouses(t: TenantTx, keys: readonly StockKey[]): Promise<void> {
  if (keys.length === 0) return;
  const names = [...new Set(keys.map((k) => `stock:${t.companyId}:${k.itemId}:${k.warehouseId}`))];
  await t.tx.execute(sql`
    select pg_advisory_xact_lock(s.h)
      from (select distinct hashtextextended(n, 0) as h
              from unnest(${`{${names.join(',')}}`}::text[]) as n
             order by 1) as s`);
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
      binId: stockLedger.binId,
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
      stockLedger.binId,
      stockLedger.documentLineId,
      stockLedger.postingDate,
    )
    .having(sql`sum(${stockLedger.qtyIn} - ${stockLedger.qtyOut}) <> 0`)
    .orderBy(
      asc(stockLedger.itemId),
      asc(stockLedger.warehouseId),
      sql`${stockLedger.binId} asc nulls first`,
      asc(stockLedger.documentLineId),
      asc(stockLedger.postingDate),
    );
}

/**
 * Items of the company by id (whatever their status), with their UOM code. `share` locks the items
 * `FOR SHARE` until the transaction ends, so an item can't be deactivated (`FOR UPDATE` in the item
 * service) while stock of it is being posted. The lock is a statement of its own BEFORE the joined
 * read: after waiting for an edit that changed the unit, a locking join would lose the row.
 */
export async function loadItemRefs(
  t: TenantTx,
  ids: readonly string[],
  options: { share?: boolean } = {},
): Promise<Map<string, ItemRef>> {
  if (ids.length === 0) return new Map();
  const wanted = and(eq(items.companyId, t.companyId), inArray(items.id, [...ids]));
  if (options.share === true) {
    await t.tx
      .select({ id: items.id })
      .from(items)
      .where(wanted)
      .orderBy(asc(items.id))
      .for('share');
  }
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
    .where(wanted);
  return new Map(rows.map((row) => [row.id, row]));
}

/**
 * Warehouses of the company by id (whatever their status). `share` locks them `FOR SHARE` until
 * the transaction ends, so "Uses bins" can't be switched and the warehouse can't be deactivated
 * (`FOR UPDATE` in the warehouse service) while new stock is being posted into them.
 */
export async function loadWarehouseRefs(
  t: TenantTx,
  ids: readonly string[],
  options: { share?: boolean } = {},
): Promise<Map<string, WarehouseRef>> {
  if (ids.length === 0) return new Map();
  const query = t.tx
    .select({
      id: warehouses.id,
      code: warehouses.code,
      name: warehouses.name,
      isActive: warehouses.isActive,
      usesBins: warehouses.usesBins,
    })
    .from(warehouses)
    .where(and(eq(warehouses.companyId, t.companyId), inArray(warehouses.id, [...ids])))
    .orderBy(asc(warehouses.id));
  const rows = options.share === true ? await query.for('share') : await query;
  return new Map(rows.map((row) => [row.id, row]));
}

/**
 * Bins of the company by id (whatever their status). `share` locks them `FOR SHARE`, so a bin
 * can't be deactivated (`FOR UPDATE` in the bin service) while stock is being posted into it.
 */
export async function loadBinRefs(
  t: TenantTx,
  ids: readonly string[],
  options: { share?: boolean } = {},
): Promise<Map<string, BinRef>> {
  if (ids.length === 0) return new Map();
  const query = t.tx
    .select({
      id: bins.id,
      warehouseId: bins.warehouseId,
      code: bins.code,
      name: bins.name,
      isActive: bins.isActive,
    })
    .from(bins)
    .where(and(eq(bins.companyId, t.companyId), inArray(bins.id, [...ids])))
    .orderBy(asc(bins.id));
  const rows = options.share === true ? await query.for('share') : await query;
  return new Map(rows.map((row) => [row.id, row]));
}

/**
 * Creates the missing balance rows (qty 0) and locks every row `FOR UPDATE`, in item → warehouse
 * → bin (no bin first) order, so concurrent postings over overlapping keys queue instead of
 * deadlocking. Returns the current qty (`numeric` text) per `stockKeyOf` key.
 */
export async function lockBalances(
  t: TenantTx,
  keys: readonly StockKey[],
): Promise<Map<string, string>> {
  if (keys.length === 0) return new Map();
  await t.tx
    .insert(stockBalances)
    .values(
      keys.map((k) => ({
        companyId: t.companyId,
        itemId: k.itemId,
        warehouseId: k.warehouseId,
        binId: k.binId,
      })),
    )
    .onConflictDoNothing();
  const rows = await t.tx
    .select({
      itemId: stockBalances.itemId,
      warehouseId: stockBalances.warehouseId,
      binId: stockBalances.binId,
      qty: stockBalances.qty,
    })
    .from(stockBalances)
    .where(
      and(
        eq(stockBalances.companyId, t.companyId),
        sql`(${stockBalances.itemId}, ${stockBalances.warehouseId}, coalesce(${stockBalances.binId}, ${NO_BIN}::uuid)) in (${keyTuples(keys)})`,
      ),
    )
    .orderBy(
      asc(stockBalances.itemId),
      asc(stockBalances.warehouseId),
      sql`${stockBalances.binId} asc nulls first`,
    )
    .for('update');
  return new Map(rows.map((row) => [stockKeyOf(row.itemId, row.warehouseId, row.binId), row.qty]));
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
      binId: row.binId,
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
    deltas.map(
      (d) =>
        sql`(${d.itemId}::uuid, ${d.warehouseId}::uuid, ${d.binId}::uuid, ${d.delta}::numeric)`,
    ),
    sql`, `,
  );
  const rows = await t.tx.execute<{
    item_id: string;
    warehouse_id: string;
    bin_id: string | null;
    qty: string;
  }>(sql`
    update ${stockBalances} as b
       set qty = b.qty + v.delta, updated_at = now()
      from (values ${values}) as v(item_id, warehouse_id, bin_id, delta)
     where b.company_id = ${t.companyId}
       and b.item_id = v.item_id
       and b.warehouse_id = v.warehouse_id
       and b.bin_id is not distinct from v.bin_id
    returning b.item_id, b.warehouse_id, b.bin_id, b.qty::text as qty`);
  return new Map(
    rows.map((row) => [stockKeyOf(row.item_id, row.warehouse_id, row.bin_id), row.qty]),
  );
}

/**
 * Stock on hand of an item: in one warehouse (all its bins), in one bin, or across all warehouses
 * (`numeric` text).
 */
export async function sumBalance(
  t: TenantTx,
  filter: { itemId: string; warehouseId?: string | undefined; binId?: string | null | undefined },
): Promise<string> {
  const conditions = [
    eq(stockBalances.companyId, t.companyId),
    eq(stockBalances.itemId, filter.itemId),
  ];
  if (filter.warehouseId !== undefined) {
    conditions.push(eq(stockBalances.warehouseId, filter.warehouseId));
  }
  if (filter.binId !== undefined) {
    conditions.push(
      filter.binId === null ? isNull(stockBalances.binId) : eq(stockBalances.binId, filter.binId),
    );
  }
  const [row] = await t.tx
    .select({ qty: sql<string>`coalesce(sum(${stockBalances.qty}), 0)::numeric(15,3)::text` })
    .from(stockBalances)
    .where(and(...conditions));
  return row?.qty ?? '0.000';
}
