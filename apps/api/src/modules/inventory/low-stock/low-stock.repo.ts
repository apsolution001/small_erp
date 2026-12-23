/**
 * Low Stock report queries (read only). Every query runs in a `TenantTx` and ALSO filters by
 * `t.companyId`; masters are joined on id AND company.
 *
 * A row = an ACTIVE item with a reorder level above 0 whose total stock across ALL the company's
 * warehouses (`stock_balances`, 0 when it has none) is below that level.
 * shortage = reorder level − total stock. The item's default supplier, delivery days and minimum
 * order quantity come along, so the user sees who to order from, how long it takes and how much.
 */
import { and, asc, count, desc, eq, gt, sql, type SQL } from 'drizzle-orm';
import { allRows, listPage, searchCondition, type ListPage } from '../../../core/list/list-page.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { items, stockBalances, suppliers, uoms } from '../../../db/schema/index.js';
import { ITEM_SEARCH_COLUMNS } from '../../masters/item/item.repo.js';

export type LowStockSort = 'item' | 'shortage';

/** Parsed `lowStockQuerySchema`. */
export interface LowStockQuery {
  page: number;
  pageSize: number;
  q?: string | undefined;
  sort?: LowStockSort | undefined;
  dir: 'asc' | 'desc';
}

export type LowStockExportQuery = Omit<LowStockQuery, 'page' | 'pageSize'>;

export interface LowStockRow {
  itemId: string;
  itemCode: string;
  itemName: string;
  uomCode: string;
  uomDecimals: number;
  totalQty: string;
  reorderLevel: string;
  shortage: string;
  /** The item's default supplier; all three are null when it has none. */
  supplierId: string | null;
  supplierCode: string | null;
  supplierName: string | null;
  minOrderQty: string;
  leadTimeDays: number;
}

/** Total stock per item across all warehouses of the company. */
function itemTotals(t: TenantTx) {
  return t.tx
    .select({
      itemId: stockBalances.itemId,
      total: sql<string>`sum(${stockBalances.qty})`.as('total'),
    })
    .from(stockBalances)
    .where(eq(stockBalances.companyId, t.companyId))
    .groupBy(stockBalances.itemId)
    .as('item_totals');
}

function reportRows(t: TenantTx, q: string | undefined) {
  const totals = itemTotals(t);
  const total = sql`coalesce(${totals.total}, 0)`;
  const shortage = sql<string>`(${items.reorderLevel} - ${total})`;
  const where: SQL | undefined = and(
    eq(items.companyId, t.companyId),
    eq(items.isActive, true),
    gt(items.reorderLevel, '0'),
    sql`${total} < ${items.reorderLevel}`,
    searchCondition(ITEM_SEARCH_COLUMNS, q),
  );
  const query = t.tx
    .select({
      itemId: items.id,
      itemCode: items.code,
      itemName: items.name,
      uomCode: uoms.code,
      uomDecimals: uoms.decimals,
      // Raw SQL columns carry an alias so the query also works as the counting subquery.
      totalQty: sql<string>`${total}::numeric(15,3)::text`.as('total_qty'),
      reorderLevel: items.reorderLevel,
      shortage: sql<string>`${shortage}::numeric(15,3)::text`.as('shortage'),
      supplierId: suppliers.id,
      supplierCode: suppliers.code,
      supplierName: suppliers.name,
      minOrderQty: items.minOrderQty,
      leadTimeDays: items.leadTimeDays,
    })
    .from(items)
    .innerJoin(uoms, and(eq(uoms.id, items.uomId), eq(uoms.companyId, items.companyId)))
    .leftJoin(
      suppliers,
      and(eq(suppliers.id, items.defaultSupplierId), eq(suppliers.companyId, items.companyId)),
    )
    .leftJoin(totals, eq(totals.itemId, items.id))
    .where(where)
    .$dynamic();
  return { query, shortage };
}

function ordered(t: TenantTx, query: LowStockExportQuery) {
  const { query: rows, shortage } = reportRows(t, query.q);
  const direction = query.dir === 'desc' ? desc : asc;
  const first = query.sort === 'shortage' ? direction(shortage) : direction(items.code);
  return rows.orderBy(first, asc(items.code), asc(items.id));
}

export function listLowStock(t: TenantTx, query: LowStockQuery): Promise<ListPage<LowStockRow>> {
  return listPage(query, {
    rows: (limit, offset) => ordered(t, query).limit(limit).offset(offset),
    count: () => countLowStock(t, query.q),
  });
}

/** Every row of the filters, in report order (export). */
export function allLowStock(t: TenantTx, query: LowStockExportQuery): Promise<LowStockRow[]> {
  return allRows((limit, offset) => ordered(t, query).limit(limit).offset(offset));
}

/** How many items are low (menu badge: no search). */
export async function countLowStock(t: TenantTx, q?: string): Promise<number> {
  const [row] = await t.tx
    .select({ count: count() })
    .from(reportRows(t, q).query.as('low_stock_rows'));
  return row?.count ?? 0;
}
