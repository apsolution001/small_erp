/**
 * Stock on Hand report queries (read only): item × warehouse (× bin) quantities from `stock_balances`
 * (kept equal to the ledger sum by the core stock service, in the same transaction). Every query
 * runs in a `TenantTx` and ALSO filters by `t.companyId`; masters are joined on id AND company.
 *
 * - Rows with qty 0 are never listed (an item + warehouse whose stock was all used, or a balance
 *   row the engine created while checking a posting). "What is short" is the Low Stock report.
 * - `belowReorder`: the item's total across ALL the company's warehouses (not only the filtered
 *   one) is below its reorder level. A reorder level of 0 is never "below".
 * - `aboveMaximum`: the same total is above the item's maximum stock level. 0 = no maximum, never "above".
 */
import { and, asc, count, desc, eq, gt, ne, sql, type SQL } from 'drizzle-orm';
import { allRows, listPage, searchCondition, type ListPage } from '../../../core/list/list-page.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { bins, items, stockBalances, uoms, warehouses } from '../../../db/schema/index.js';
import { ITEM_SEARCH_COLUMNS } from '../../masters/item/item.repo.js';

export type ItemType = 'RM' | 'FG' | 'SCRAP';
export type StockOnHandSort = 'item' | 'warehouse' | 'bin' | 'qty';

/** Parsed `stockOnHandQuerySchema`. */
export interface StockOnHandQuery {
  page: number;
  pageSize: number;
  q?: string | undefined;
  sort?: StockOnHandSort | undefined;
  dir: 'asc' | 'desc';
  itemType?: ItemType | undefined;
  warehouseId?: string | undefined;
  binId?: string | undefined;
  belowReorder?: boolean | undefined;
}

export type StockOnHandExportQuery = Omit<StockOnHandQuery, 'page' | 'pageSize'>;

export interface StockOnHandRow {
  itemId: string;
  itemCode: string;
  itemName: string;
  itemType: ItemType;
  uomCode: string;
  uomDecimals: number;
  warehouseId: string;
  warehouseCode: string;
  warehouseName: string;
  binId: string | null;
  binCode: string | null;
  binName: string | null;
  qty: string;
  reorderLevel: string;
  maxStockLevel: string;
  belowReorder: boolean;
  aboveMaximum: boolean;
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

/** The report rows of the filters, unordered and unpaged (callers add order and paging). */
function reportRows(t: TenantTx, query: StockOnHandExportQuery) {
  const totals = itemTotals(t);
  const belowReorder = sql<boolean>`(${totals.total} < ${items.reorderLevel})`;
  const aboveMaximum = sql<boolean>`(${items.maxStockLevel} > 0 and ${totals.total} > ${items.maxStockLevel})`;
  // Raw SQL columns carry an alias so the query also works as the counting subquery.
  return t.tx
    .select({
      itemId: items.id,
      itemCode: items.code,
      itemName: items.name,
      // `items_item_type_ck` keeps it inside the fixed list.
      itemType: sql<ItemType>`${items.itemType}`.as('item_type'),
      uomCode: uoms.code,
      uomDecimals: uoms.decimals,
      warehouseId: warehouses.id,
      warehouseCode: warehouses.code,
      warehouseName: warehouses.name,
      binId: stockBalances.binId,
      binCode: bins.code,
      binName: bins.name,
      qty: stockBalances.qty,
      reorderLevel: items.reorderLevel,
      maxStockLevel: items.maxStockLevel,
      belowReorder: belowReorder.as('below_reorder'),
      aboveMaximum: aboveMaximum.as('above_maximum'),
    })
    .from(stockBalances)
    .innerJoin(
      items,
      and(eq(items.id, stockBalances.itemId), eq(items.companyId, stockBalances.companyId)),
    )
    .innerJoin(uoms, and(eq(uoms.id, items.uomId), eq(uoms.companyId, items.companyId)))
    .innerJoin(
      warehouses,
      and(
        eq(warehouses.id, stockBalances.warehouseId),
        eq(warehouses.companyId, stockBalances.companyId),
      ),
    )
    .leftJoin(
      bins,
      and(eq(bins.id, stockBalances.binId), eq(bins.companyId, stockBalances.companyId)),
    )
    .innerJoin(totals, eq(totals.itemId, stockBalances.itemId))
    .where(filterWhere(t, query, belowReorder))
    .$dynamic();
}

function filterWhere(
  t: TenantTx,
  query: StockOnHandExportQuery,
  belowReorder: SQL<boolean>,
): SQL | undefined {
  return and(
    eq(stockBalances.companyId, t.companyId),
    ne(stockBalances.qty, '0'),
    query.itemType === undefined ? undefined : eq(items.itemType, query.itemType),
    query.warehouseId === undefined ? undefined : eq(stockBalances.warehouseId, query.warehouseId),
    query.binId === undefined ? undefined : eq(stockBalances.binId, query.binId),
    query.belowReorder === true ? and(gt(items.reorderLevel, '0'), belowReorder) : undefined,
    searchCondition(ITEM_SEARCH_COLUMNS, query.q),
  );
}

function orderOf(query: Pick<StockOnHandQuery, 'sort' | 'dir'>): SQL[] {
  const direction = query.dir === 'desc' ? desc : asc;
  const first = {
    item: items.code,
    warehouse: warehouses.code,
    bin: bins.code,
    qty: stockBalances.qty,
  }[query.sort ?? 'item'];
  return [
    direction(first),
    asc(items.code),
    asc(warehouses.code),
    asc(stockBalances.itemId),
    asc(stockBalances.warehouseId),
    sql`${stockBalances.binId} asc nulls first`,
  ];
}

export async function listStockOnHand(
  t: TenantTx,
  query: StockOnHandQuery,
): Promise<ListPage<StockOnHandRow>> {
  return listPage(query, {
    rows: (limit, offset) =>
      reportRows(t, query)
        .orderBy(...orderOf(query))
        .limit(limit)
        .offset(offset),
    count: async () => {
      const [row] = await t.tx
        .select({ count: count() })
        .from(reportRows(t, query).as('report_rows'));
      return row?.count ?? 0;
    },
  });
}

/** Every row of the filters, in report order (export). */
export function allStockOnHand(
  t: TenantTx,
  query: StockOnHandExportQuery,
): Promise<StockOnHandRow[]> {
  return allRows((limit, offset) =>
    reportRows(t, query)
      .orderBy(...orderOf(query))
      .limit(limit)
      .offset(offset),
  );
}
