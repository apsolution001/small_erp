/**
 * Opening Stock queries. Every function takes a `TenantTx` and ALSO filters by `t.companyId`; RLS
 * is the second net. Joined masters (warehouse, item, unit) are joined on id AND company, so a row
 * can never show another company's record.
 *
 * Stock itself is never written here: posting and cancelling go through the core stock service.
 * This repo only READS `stock_ledger` for the one-time opening rule.
 */
import { and, asc, eq, gte, inArray, lte, ne, sql, type SQL } from 'drizzle-orm';
import {
  allRows,
  listOrderBy,
  listPage,
  listSpec,
  listWhere,
  type ListPage,
} from '../../../core/list/list-page.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import {
  bins,
  items,
  openingStockLines,
  openingStocks,
  stockLedger,
  uoms,
  warehouses,
} from '../../../db/schema/index.js';
import type { DocumentStatus } from '../stock-document-rules.js';

/** The ledger document type of an opening stock (`STOCK_DOCUMENT_TYPES`). */
export const OPENING_STOCK_DOCUMENT_TYPE = 'openingStock';

export interface OpeningStockHeaderValues {
  documentDate: string;
  warehouseId: string;
  notes: string | null;
}

export interface OpeningStockLineValues {
  itemId: string;
  binId: string | null;
  /** Positive decimal text (`"12.5"`). */
  qty: string;
}

export interface OpeningStockHeaderRow extends OpeningStockHeaderValues {
  id: string;
  number: string | null;
  status: DocumentStatus;
  warehouseCode: string;
  warehouseName: string;
  createdAt: Date;
  updatedAt: Date;
  postedAt: Date | null;
  cancelledAt: Date | null;
}

export interface OpeningStockLineRow {
  id: string;
  lineNo: number;
  itemId: string;
  itemCode: string;
  itemName: string;
  uomCode: string;
  uomDecimals: number;
  binId: string | null;
  binCode: string | null;
  binName: string | null;
  /** `numeric(15,3)` text (`"12.500"`). */
  qty: string;
}

export type OpeningStockSort = 'number' | 'documentDate';

/** Parsed `openingStockListQuerySchema`. */
export interface OpeningStockListQuery {
  page: number;
  pageSize: number;
  q?: string | undefined;
  sort?: OpeningStockSort | undefined;
  dir: 'asc' | 'desc';
  status?: DocumentStatus | undefined;
  warehouseId?: string | undefined;
  dateFrom?: string | undefined;
  dateTo?: string | undefined;
}

export type OpeningStockExportQuery = Omit<OpeningStockListQuery, 'page' | 'pageSize'>;

const headerColumns = {
  id: openingStocks.id,
  number: openingStocks.number,
  documentDate: openingStocks.documentDate,
  // `opening_stocks_status_ck` keeps the value inside the fixed list.
  status: sql<DocumentStatus>`${openingStocks.status}`,
  notes: openingStocks.notes,
  warehouseId: openingStocks.warehouseId,
  warehouseCode: warehouses.code,
  warehouseName: warehouses.name,
  createdAt: openingStocks.createdAt,
  updatedAt: openingStocks.updatedAt,
  postedAt: openingStocks.postedAt,
  cancelledAt: openingStocks.cancelledAt,
};

const spec = listSpec<OpeningStockSort>({
  search: [openingStocks.number],
  sort: { number: openingStocks.number, documentDate: openingStocks.documentDate },
  defaultSort: 'documentDate',
  id: openingStocks.id,
  isActive: null,
});

const inCompany = (t: TenantTx) => eq(openingStocks.companyId, t.companyId);

function selectHeaders(t: TenantTx) {
  return t.tx
    .select(headerColumns)
    .from(openingStocks)
    .innerJoin(
      warehouses,
      and(
        eq(warehouses.id, openingStocks.warehouseId),
        eq(warehouses.companyId, openingStocks.companyId),
      ),
    );
}

function filterWhere(t: TenantTx, query: OpeningStockExportQuery): SQL | undefined {
  return listWhere(
    spec,
    { q: query.q, status: 'all' },
    inCompany(t),
    query.status === undefined ? undefined : eq(openingStocks.status, query.status),
    query.warehouseId === undefined ? undefined : eq(openingStocks.warehouseId, query.warehouseId),
    query.dateFrom === undefined ? undefined : gte(openingStocks.documentDate, query.dateFrom),
    query.dateTo === undefined ? undefined : lte(openingStocks.documentDate, query.dateTo),
  );
}

export function listOpeningStocks(
  t: TenantTx,
  query: OpeningStockListQuery,
): Promise<ListPage<OpeningStockHeaderRow>> {
  const where = filterWhere(t, query);
  return listPage(query, {
    rows: (limit, offset) =>
      selectHeaders(t)
        .where(where)
        .orderBy(...listOrderBy(spec, query))
        .limit(limit)
        .offset(offset),
    count: () => t.tx.$count(openingStocks, where),
  });
}

/** Every header matching the list filters, in list order (export). */
export function allOpeningStocks(
  t: TenantTx,
  query: OpeningStockExportQuery,
): Promise<OpeningStockHeaderRow[]> {
  const where = filterWhere(t, query);
  return allRows((limit, offset) =>
    selectHeaders(t)
      .where(where)
      .orderBy(...listOrderBy(spec, query))
      .limit(limit)
      .offset(offset),
  );
}

/**
 * One header of the company, or null. `forUpdate` locks the document row until the transaction
 * ends: every edit, delete, post and cancel of the same document queues behind it.
 */
export async function findOpeningStock(
  t: TenantTx,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<OpeningStockHeaderRow | null> {
  const query = selectHeaders(t).where(and(inCompany(t), eq(openingStocks.id, id)));
  const [row] =
    options.forUpdate === true ? await query.for('update', { of: openingStocks }) : await query;
  return row ?? null;
}

/** The lines of a document, in line order, with item and unit. */
export function openingStockLinesOf(
  t: TenantTx,
  documentId: string,
): Promise<OpeningStockLineRow[]> {
  return t.tx
    .select({
      id: openingStockLines.id,
      lineNo: openingStockLines.lineNo,
      itemId: openingStockLines.itemId,
      itemCode: items.code,
      itemName: items.name,
      uomCode: uoms.code,
      uomDecimals: uoms.decimals,
      binId: openingStockLines.binId,
      binCode: bins.code,
      binName: bins.name,
      qty: openingStockLines.qty,
    })
    .from(openingStockLines)
    .innerJoin(
      items,
      and(eq(items.id, openingStockLines.itemId), eq(items.companyId, openingStockLines.companyId)),
    )
    .innerJoin(uoms, and(eq(uoms.id, items.uomId), eq(uoms.companyId, items.companyId)))
    .leftJoin(
      bins,
      and(eq(bins.id, openingStockLines.binId), eq(bins.companyId, openingStockLines.companyId)),
    )
    .where(
      and(
        eq(openingStockLines.companyId, t.companyId),
        eq(openingStockLines.documentId, documentId),
      ),
    )
    .orderBy(asc(openingStockLines.lineNo));
}

export async function insertOpeningStock(
  t: TenantTx,
  values: OpeningStockHeaderValues,
  userId: string,
): Promise<string> {
  const [row] = await t.tx
    .insert(openingStocks)
    .values({ ...values, companyId: t.companyId, createdBy: userId, updatedBy: userId })
    .returning({ id: openingStocks.id });
  if (!row) throw new Error('Opening stock insert returned no row');
  return row.id;
}

export async function updateOpeningStock(
  t: TenantTx,
  id: string,
  values: OpeningStockHeaderValues,
  userId: string,
): Promise<void> {
  await t.tx
    .update(openingStocks)
    .set({ ...values, updatedBy: userId })
    .where(and(inCompany(t), eq(openingStocks.id, id)));
}

/** Replaces every line of a draft (line numbers 1…n in the given order). */
export async function replaceOpeningStockLines(
  t: TenantTx,
  documentId: string,
  lines: readonly OpeningStockLineValues[],
): Promise<void> {
  await t.tx
    .delete(openingStockLines)
    .where(
      and(
        eq(openingStockLines.companyId, t.companyId),
        eq(openingStockLines.documentId, documentId),
      ),
    );
  if (lines.length === 0) return;
  await t.tx.insert(openingStockLines).values(
    lines.map((line, index) => ({
      companyId: t.companyId,
      documentId,
      lineNo: index + 1,
      itemId: line.itemId,
      binId: line.binId,
      qty: line.qty,
    })),
  );
}

/** Deletes a draft (its lines go with it: `on delete cascade`). */
export async function deleteOpeningStock(t: TenantTx, id: string): Promise<void> {
  await t.tx.delete(openingStocks).where(and(inCompany(t), eq(openingStocks.id, id)));
}

export async function markOpeningStockPosted(
  t: TenantTx,
  id: string,
  number: string,
  userId: string,
): Promise<void> {
  await t.tx
    .update(openingStocks)
    .set({
      status: 'POSTED',
      number,
      postedAt: sql`now()`,
      postedBy: userId,
      updatedBy: userId,
    })
    .where(and(inCompany(t), eq(openingStocks.id, id)));
}

export async function markOpeningStockCancelled(
  t: TenantTx,
  id: string,
  userId: string,
): Promise<void> {
  await t.tx
    .update(openingStocks)
    .set({ status: 'CANCELLED', cancelledAt: sql`now()`, cancelledBy: userId, updatedBy: userId })
    .where(and(inCompany(t), eq(openingStocks.id, id)));
}

/**
 * One-time rule, part 1: of `itemIds`, those that already have a POSTED (not cancelled) opening
 * stock in `warehouseId` on another document → that document's number.
 */
export async function postedOpeningNumbers(
  t: TenantTx,
  warehouseId: string,
  itemIds: readonly string[],
  excludeDocumentId: string,
): Promise<Map<string, string>> {
  if (itemIds.length === 0) return new Map();
  const rows = await t.tx
    .select({ itemId: openingStockLines.itemId, number: openingStocks.number })
    .from(openingStockLines)
    .innerJoin(
      openingStocks,
      and(
        eq(openingStocks.id, openingStockLines.documentId),
        eq(openingStocks.companyId, openingStockLines.companyId),
      ),
    )
    .where(
      and(
        eq(openingStockLines.companyId, t.companyId),
        eq(openingStocks.status, 'POSTED'),
        eq(openingStocks.warehouseId, warehouseId),
        ne(openingStocks.id, excludeDocumentId),
        inArray(openingStockLines.itemId, [...itemIds]),
      ),
    )
    .orderBy(asc(openingStocks.number));
  const found = new Map<string, string>();
  for (const row of rows) {
    if (!found.has(row.itemId)) found.set(row.itemId, row.number ?? '');
  }
  return found;
}

/**
 * One-time rule, part 2: of `itemIds`, those with ANY stock ledger row in `warehouseId` from a
 * document that is not an opening stock (opening stock must come first). Opening-stock rows are
 * left out: a cancelled opening stock leaves its IN + reversal rows behind, and the item may then
 * get a new opening stock (part 1 covers the posted ones).
 */
export async function itemsWithOtherMovements(
  t: TenantTx,
  warehouseId: string,
  itemIds: readonly string[],
): Promise<Set<string>> {
  if (itemIds.length === 0) return new Set();
  const rows = await t.tx
    .selectDistinct({ itemId: stockLedger.itemId })
    .from(stockLedger)
    .where(
      and(
        eq(stockLedger.companyId, t.companyId),
        eq(stockLedger.warehouseId, warehouseId),
        inArray(stockLedger.itemId, [...itemIds]),
        ne(stockLedger.documentType, OPENING_STOCK_DOCUMENT_TYPE),
      ),
    );
  return new Set(rows.map((row) => row.itemId));
}
