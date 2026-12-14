/**
 * Stock Adjustment queries. Every function takes a `TenantTx` and ALSO filters by `t.companyId`;
 * RLS is the second net. Joined masters (warehouse, item, unit) are joined on id AND company.
 * Stock is never written here: posting and cancelling go through the core stock service.
 */
import { and, asc, eq, gte, lte, sql, type SQL } from 'drizzle-orm';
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
  stockAdjustmentLines,
  stockAdjustments,
  uoms,
  warehouses,
} from '../../../db/schema/index.js';
import type { DocumentStatus } from '../stock-document-rules.js';

export type AdjustmentReason = 'DAMAGE' | 'COUNT_DIFFERENCE' | 'EXPIRED' | 'OTHER';
export type AdjustmentDirection = 'IN' | 'OUT';

export interface AdjustmentHeaderValues {
  documentDate: string;
  warehouseId: string;
  reason: AdjustmentReason;
  notes: string | null;
}

export interface AdjustmentLineValues {
  itemId: string;
  binId: string | null;
  /** Positive decimal text (`"12.5"`). */
  qty: string;
  direction: AdjustmentDirection;
}

export interface AdjustmentHeaderRow extends AdjustmentHeaderValues {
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

export interface AdjustmentLineRow {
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
  direction: AdjustmentDirection;
}

export type AdjustmentSort = 'number' | 'documentDate';

/** Parsed `stockAdjustmentListQuerySchema`. */
export interface AdjustmentListQuery {
  page: number;
  pageSize: number;
  q?: string | undefined;
  sort?: AdjustmentSort | undefined;
  dir: 'asc' | 'desc';
  status?: DocumentStatus | undefined;
  warehouseId?: string | undefined;
  reason?: AdjustmentReason | undefined;
  dateFrom?: string | undefined;
  dateTo?: string | undefined;
}

export type AdjustmentExportQuery = Omit<AdjustmentListQuery, 'page' | 'pageSize'>;

const headerColumns = {
  id: stockAdjustments.id,
  number: stockAdjustments.number,
  documentDate: stockAdjustments.documentDate,
  // The status / reason CHECK constraints keep these inside their fixed lists.
  status: sql<DocumentStatus>`${stockAdjustments.status}`,
  reason: sql<AdjustmentReason>`${stockAdjustments.reason}`,
  notes: stockAdjustments.notes,
  warehouseId: stockAdjustments.warehouseId,
  warehouseCode: warehouses.code,
  warehouseName: warehouses.name,
  createdAt: stockAdjustments.createdAt,
  updatedAt: stockAdjustments.updatedAt,
  postedAt: stockAdjustments.postedAt,
  cancelledAt: stockAdjustments.cancelledAt,
};

const spec = listSpec<AdjustmentSort>({
  search: [stockAdjustments.number],
  sort: { number: stockAdjustments.number, documentDate: stockAdjustments.documentDate },
  defaultSort: 'documentDate',
  id: stockAdjustments.id,
  isActive: null,
});

const inCompany = (t: TenantTx) => eq(stockAdjustments.companyId, t.companyId);

function selectHeaders(t: TenantTx) {
  return t.tx
    .select(headerColumns)
    .from(stockAdjustments)
    .innerJoin(
      warehouses,
      and(
        eq(warehouses.id, stockAdjustments.warehouseId),
        eq(warehouses.companyId, stockAdjustments.companyId),
      ),
    );
}

function filterWhere(t: TenantTx, query: AdjustmentExportQuery): SQL | undefined {
  return listWhere(
    spec,
    { q: query.q, status: 'all' },
    inCompany(t),
    query.status === undefined ? undefined : eq(stockAdjustments.status, query.status),
    query.warehouseId === undefined
      ? undefined
      : eq(stockAdjustments.warehouseId, query.warehouseId),
    query.reason === undefined ? undefined : eq(stockAdjustments.reason, query.reason),
    query.dateFrom === undefined ? undefined : gte(stockAdjustments.documentDate, query.dateFrom),
    query.dateTo === undefined ? undefined : lte(stockAdjustments.documentDate, query.dateTo),
  );
}

export function listAdjustments(
  t: TenantTx,
  query: AdjustmentListQuery,
): Promise<ListPage<AdjustmentHeaderRow>> {
  const where = filterWhere(t, query);
  return listPage(query, {
    rows: (limit, offset) =>
      selectHeaders(t)
        .where(where)
        .orderBy(...listOrderBy(spec, query))
        .limit(limit)
        .offset(offset),
    count: () => t.tx.$count(stockAdjustments, where),
  });
}

/** Every header matching the list filters, in list order (export). */
export function allAdjustments(
  t: TenantTx,
  query: AdjustmentExportQuery,
): Promise<AdjustmentHeaderRow[]> {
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
 * One header of the company, or null. `forUpdate` locks the document row (only that table) until
 * the transaction ends: every edit, delete, post and cancel of the same document queues behind it.
 */
export async function findAdjustment(
  t: TenantTx,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<AdjustmentHeaderRow | null> {
  const query = selectHeaders(t).where(and(inCompany(t), eq(stockAdjustments.id, id)));
  const [row] =
    options.forUpdate === true ? await query.for('update', { of: stockAdjustments }) : await query;
  return row ?? null;
}

/** The lines of a document, in line order, with item and unit. */
export function adjustmentLinesOf(t: TenantTx, documentId: string): Promise<AdjustmentLineRow[]> {
  return t.tx
    .select({
      id: stockAdjustmentLines.id,
      lineNo: stockAdjustmentLines.lineNo,
      itemId: stockAdjustmentLines.itemId,
      itemCode: items.code,
      itemName: items.name,
      uomCode: uoms.code,
      uomDecimals: uoms.decimals,
      binId: stockAdjustmentLines.binId,
      binCode: bins.code,
      binName: bins.name,
      qty: stockAdjustmentLines.qty,
      // `stock_adjustment_lines_direction_ck` keeps it IN or OUT.
      direction: sql<AdjustmentDirection>`${stockAdjustmentLines.direction}`,
    })
    .from(stockAdjustmentLines)
    .innerJoin(
      items,
      and(
        eq(items.id, stockAdjustmentLines.itemId),
        eq(items.companyId, stockAdjustmentLines.companyId),
      ),
    )
    .innerJoin(uoms, and(eq(uoms.id, items.uomId), eq(uoms.companyId, items.companyId)))
    .leftJoin(
      bins,
      and(
        eq(bins.id, stockAdjustmentLines.binId),
        eq(bins.companyId, stockAdjustmentLines.companyId),
      ),
    )
    .where(
      and(
        eq(stockAdjustmentLines.companyId, t.companyId),
        eq(stockAdjustmentLines.documentId, documentId),
      ),
    )
    .orderBy(asc(stockAdjustmentLines.lineNo));
}

export async function insertAdjustment(
  t: TenantTx,
  values: AdjustmentHeaderValues,
  userId: string,
): Promise<string> {
  const [row] = await t.tx
    .insert(stockAdjustments)
    .values({ ...values, companyId: t.companyId, createdBy: userId, updatedBy: userId })
    .returning({ id: stockAdjustments.id });
  if (!row) throw new Error('Stock adjustment insert returned no row');
  return row.id;
}

export async function updateAdjustment(
  t: TenantTx,
  id: string,
  values: AdjustmentHeaderValues,
  userId: string,
): Promise<void> {
  await t.tx
    .update(stockAdjustments)
    .set({ ...values, updatedBy: userId })
    .where(and(inCompany(t), eq(stockAdjustments.id, id)));
}

/** Replaces every line of a draft (line numbers 1…n in the given order). */
export async function replaceAdjustmentLines(
  t: TenantTx,
  documentId: string,
  lines: readonly AdjustmentLineValues[],
): Promise<void> {
  await t.tx
    .delete(stockAdjustmentLines)
    .where(
      and(
        eq(stockAdjustmentLines.companyId, t.companyId),
        eq(stockAdjustmentLines.documentId, documentId),
      ),
    );
  if (lines.length === 0) return;
  await t.tx.insert(stockAdjustmentLines).values(
    lines.map((line, index) => ({
      companyId: t.companyId,
      documentId,
      lineNo: index + 1,
      itemId: line.itemId,
      binId: line.binId,
      qty: line.qty,
      direction: line.direction,
    })),
  );
}

/** Deletes a draft (its lines go with it: `on delete cascade`). */
export async function deleteAdjustment(t: TenantTx, id: string): Promise<void> {
  await t.tx.delete(stockAdjustments).where(and(inCompany(t), eq(stockAdjustments.id, id)));
}

export async function markAdjustmentPosted(
  t: TenantTx,
  id: string,
  number: string,
  userId: string,
): Promise<void> {
  await t.tx
    .update(stockAdjustments)
    .set({
      status: 'POSTED',
      number,
      postedAt: sql`now()`,
      postedBy: userId,
      updatedBy: userId,
    })
    .where(and(inCompany(t), eq(stockAdjustments.id, id)));
}

export async function markAdjustmentCancelled(
  t: TenantTx,
  id: string,
  userId: string,
): Promise<void> {
  await t.tx
    .update(stockAdjustments)
    .set({ status: 'CANCELLED', cancelledAt: sql`now()`, cancelledBy: userId, updatedBy: userId })
    .where(and(inCompany(t), eq(stockAdjustments.id, id)));
}
