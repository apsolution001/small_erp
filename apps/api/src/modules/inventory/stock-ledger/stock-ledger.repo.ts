/**
 * Stock Ledger report queries (read only). Every query runs in a `TenantTx` and ALSO filters by
 * `t.companyId`; RLS is the second net.
 *
 * Rows come straight from `stock_ledger` for ONE item (+ optional warehouse, bin and date range):
 * - order: posting date, then the time the row was written, then id (unique, so pages never
 *   repeat or skip a row). A cancelled document's reversal rows carry the ORIGINAL posting date
 *   (append-only engine), so they sit on that date after the rows written before them;
 * - running balance: a window sum over the filtered rows in that chronological order, plus the
 *   balance before the range. Window functions run before ORDER BY / LIMIT, so every page (and the
 *   descending order) shows the same balance for a row;
 * - document number: each stock document table is LEFT JOINed on (type, id, company). Document
 *   types without a table yet answer null (the contract allows it). A reversal row shows the
 *   number of the document it reverses.
 */
import { and, asc, desc, eq, gte, lt, lte, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { allRows, listPage, type ListPage } from '../../../core/list/list-page.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import {
  bins,
  deliveryChallans,
  goodsReceipts,
  items,
  openingStocks,
  productionEntries,
  purchaseReturns,
  salesReturns,
  stockAdjustments,
  stockLedger,
  stockTransfers,
  uoms,
  warehouses,
} from '../../../db/schema/index.js';

export interface StockLedgerFilter {
  itemId: string;
  warehouseId?: string | undefined;
  binId?: string | undefined;
  dateFrom?: string | undefined;
  dateTo?: string | undefined;
}

/** Parsed `stockLedgerQuerySchema` (`q` is accepted by the shared paging schema and ignored). */
export interface StockLedgerQuery extends StockLedgerFilter {
  page: number;
  pageSize: number;
  sort?: 'postingDate' | undefined;
  dir: 'asc' | 'desc';
}

export type StockLedgerExportQuery = Omit<StockLedgerQuery, 'page' | 'pageSize'>;

export interface StockLedgerRow {
  id: string;
  postingDate: string;
  documentType: string;
  documentId: string;
  documentNumber: string | null;
  warehouseId: string;
  warehouseCode: string;
  warehouseName: string;
  binId: string | null;
  binCode: string | null;
  binName: string | null;
  qtyIn: string;
  qtyOut: string;
  balance: string;
}

export interface LedgerItem {
  id: string;
  code: string;
  name: string;
  uomCode: string;
  uomDecimals: number;
}

/** An item of the company (any status: history stays readable) with its unit, or null. */
export async function findLedgerItem(t: TenantTx, itemId: string): Promise<LedgerItem | null> {
  const [row] = await t.tx
    .select({
      id: items.id,
      code: items.code,
      name: items.name,
      uomCode: uoms.code,
      uomDecimals: uoms.decimals,
    })
    .from(items)
    .innerJoin(uoms, and(eq(uoms.id, items.uomId), eq(uoms.companyId, items.companyId)))
    .where(and(eq(items.companyId, t.companyId), eq(items.id, itemId)));
  return row ?? null;
}

/** Company + item (+ warehouse): the rows a balance is computed over. */
function scopeWhere(t: TenantTx, filter: StockLedgerFilter): SQL[] {
  const conditions = [
    eq(stockLedger.companyId, t.companyId),
    eq(stockLedger.itemId, filter.itemId),
  ];
  if (filter.warehouseId !== undefined) {
    conditions.push(eq(stockLedger.warehouseId, filter.warehouseId));
  }
  if (filter.binId !== undefined) {
    conditions.push(eq(stockLedger.binId, filter.binId));
  }
  return conditions;
}

function rangeWhere(t: TenantTx, filter: StockLedgerFilter): SQL | undefined {
  return and(
    ...scopeWhere(t, filter),
    filter.dateFrom === undefined ? undefined : gte(stockLedger.postingDate, filter.dateFrom),
    filter.dateTo === undefined ? undefined : lte(stockLedger.postingDate, filter.dateTo),
  );
}

/** Balance of the item (+ warehouse) before `dateFrom` (`"0.000"` without a start date). */
export async function openingBalanceOf(t: TenantTx, filter: StockLedgerFilter): Promise<string> {
  if (filter.dateFrom === undefined) return '0.000';
  const [row] = await t.tx
    .select({
      qty: sql<string>`coalesce(sum(${stockLedger.qtyIn} - ${stockLedger.qtyOut}), 0)::numeric(15,3)::text`,
    })
    .from(stockLedger)
    .where(and(...scopeWhere(t, filter), lt(stockLedger.postingDate, filter.dateFrom)));
  return row?.qty ?? '0.000';
}

/** A document table joined only for ledger rows of its type, in the same company. */
function documentJoin(
  type: string,
  table: { id: AnyPgColumn; companyId: AnyPgColumn },
): SQL | undefined {
  return and(
    eq(stockLedger.documentType, type),
    eq(table.id, stockLedger.documentId),
    eq(table.companyId, stockLedger.companyId),
  );
}

function selectRows(t: TenantTx, openingBalance: string) {
  const chronological = sql`${stockLedger.postingDate}, ${stockLedger.createdAt}, ${stockLedger.id}`;
  return t.tx
    .select({
      id: stockLedger.id,
      postingDate: stockLedger.postingDate,
      documentType: stockLedger.documentType,
      documentId: stockLedger.documentId,
      documentNumber: sql<
        string | null
      >`coalesce(${openingStocks.number}, ${stockAdjustments.number}, ${goodsReceipts.number}, ${purchaseReturns.number}, ${stockTransfers.number}, ${productionEntries.number}, ${deliveryChallans.number}, ${salesReturns.number})`,
      warehouseId: stockLedger.warehouseId,
      warehouseCode: warehouses.code,
      warehouseName: warehouses.name,
      binId: stockLedger.binId,
      binCode: bins.code,
      binName: bins.name,
      qtyIn: stockLedger.qtyIn,
      qtyOut: stockLedger.qtyOut,
      balance: sql<string>`(${openingBalance}::numeric + sum(${stockLedger.qtyIn} - ${stockLedger.qtyOut}) over (order by ${chronological} rows between unbounded preceding and current row))::numeric(15,3)::text`,
    })
    .from(stockLedger)
    .innerJoin(
      warehouses,
      and(
        eq(warehouses.id, stockLedger.warehouseId),
        eq(warehouses.companyId, stockLedger.companyId),
      ),
    )
    .leftJoin(bins, and(eq(bins.id, stockLedger.binId), eq(bins.companyId, stockLedger.companyId)))
    .leftJoin(openingStocks, documentJoin('openingStock', openingStocks))
    .leftJoin(stockAdjustments, documentJoin('stockAdjustment', stockAdjustments))
    .leftJoin(goodsReceipts, documentJoin('goodsReceipt', goodsReceipts))
    .leftJoin(purchaseReturns, documentJoin('purchaseReturn', purchaseReturns))
    .leftJoin(stockTransfers, documentJoin('stockTransfer', stockTransfers))
    .leftJoin(productionEntries, documentJoin('dailyProduction', productionEntries))
    .leftJoin(deliveryChallans, documentJoin('deliveryChallan', deliveryChallans))
    .leftJoin(salesReturns, documentJoin('salesReturn', salesReturns));
}

function orderOf(dir: 'asc' | 'desc'): SQL[] {
  const direction = dir === 'desc' ? desc : asc;
  return [
    direction(stockLedger.postingDate),
    direction(stockLedger.createdAt),
    direction(stockLedger.id),
  ];
}

export function listLedgerRows(
  t: TenantTx,
  query: StockLedgerQuery,
  openingBalance: string,
): Promise<ListPage<StockLedgerRow>> {
  const where = rangeWhere(t, query);
  return listPage(query, {
    rows: (limit, offset) =>
      selectRows(t, openingBalance)
        .where(where)
        .orderBy(...orderOf(query.dir))
        .limit(limit)
        .offset(offset),
    count: () => t.tx.$count(stockLedger, where),
  });
}

/** Every row of the filters, in report order (export). */
export function allLedgerRows(
  t: TenantTx,
  query: StockLedgerExportQuery,
  openingBalance: string,
): Promise<StockLedgerRow[]> {
  const where = rangeWhere(t, query);
  return allRows((limit, offset) =>
    selectRows(t, openingBalance)
      .where(where)
      .orderBy(...orderOf(query.dir))
      .limit(limit)
      .offset(offset),
  );
}
