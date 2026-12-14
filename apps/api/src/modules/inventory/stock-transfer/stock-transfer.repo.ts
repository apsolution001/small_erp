/**
 * Stock Transfer queries. Every function takes a `TenantTx` and ALSO filters by `t.companyId`;
 * RLS is the second net. Joined masters (both warehouses, item, unit) are joined on id AND
 * company. Stock is never written here: posting and cancelling go through the core stock service.
 */
import { and, asc, eq, gte, lte, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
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
  stockTransferLines,
  stockTransfers,
  uoms,
  warehouses,
} from '../../../db/schema/index.js';
import type { DocumentStatus } from '../stock-document-rules.js';

export interface TransferHeaderValues {
  documentDate: string;
  fromWarehouseId: string;
  toWarehouseId: string;
  notes: string | null;
}

export interface TransferLineValues {
  itemId: string;
  fromBinId: string | null;
  toBinId: string | null;
  /** Positive decimal text (`"12.5"`). */
  qty: string;
}

export interface TransferHeaderRow extends TransferHeaderValues {
  id: string;
  number: string | null;
  status: DocumentStatus;
  fromWarehouseCode: string;
  fromWarehouseName: string;
  toWarehouseCode: string;
  toWarehouseName: string;
  createdAt: Date;
  updatedAt: Date;
  postedAt: Date | null;
  cancelledAt: Date | null;
}

export interface TransferLineRow {
  id: string;
  lineNo: number;
  itemId: string;
  itemCode: string;
  itemName: string;
  uomCode: string;
  uomDecimals: number;
  fromBinId: string | null;
  fromBinCode: string | null;
  fromBinName: string | null;
  toBinId: string | null;
  toBinCode: string | null;
  toBinName: string | null;
  /** `numeric(15,3)` text (`"12.500"`). */
  qty: string;
}

export type TransferSort = 'number' | 'documentDate';

/** Parsed `stockTransferListQuerySchema`. */
export interface TransferListQuery {
  page: number;
  pageSize: number;
  q?: string | undefined;
  sort?: TransferSort | undefined;
  dir: 'asc' | 'desc';
  status?: DocumentStatus | undefined;
  fromWarehouseId?: string | undefined;
  toWarehouseId?: string | undefined;
  dateFrom?: string | undefined;
  dateTo?: string | undefined;
}

export type TransferExportQuery = Omit<TransferListQuery, 'page' | 'pageSize'>;

const fromWarehouses = alias(warehouses, 'from_warehouses');
const toWarehouses = alias(warehouses, 'to_warehouses');
const fromBins = alias(bins, 'from_bins');
const toBins = alias(bins, 'to_bins');

const headerColumns = {
  id: stockTransfers.id,
  number: stockTransfers.number,
  documentDate: stockTransfers.documentDate,
  // `stock_transfers_status_ck` keeps it inside the fixed list.
  status: sql<DocumentStatus>`${stockTransfers.status}`,
  notes: stockTransfers.notes,
  fromWarehouseId: stockTransfers.fromWarehouseId,
  fromWarehouseCode: fromWarehouses.code,
  fromWarehouseName: fromWarehouses.name,
  toWarehouseId: stockTransfers.toWarehouseId,
  toWarehouseCode: toWarehouses.code,
  toWarehouseName: toWarehouses.name,
  createdAt: stockTransfers.createdAt,
  updatedAt: stockTransfers.updatedAt,
  postedAt: stockTransfers.postedAt,
  cancelledAt: stockTransfers.cancelledAt,
};

const spec = listSpec<TransferSort>({
  search: [stockTransfers.number],
  sort: { number: stockTransfers.number, documentDate: stockTransfers.documentDate },
  defaultSort: 'documentDate',
  id: stockTransfers.id,
  isActive: null,
});

const inCompany = (t: TenantTx) => eq(stockTransfers.companyId, t.companyId);

function selectHeaders(t: TenantTx) {
  return t.tx
    .select(headerColumns)
    .from(stockTransfers)
    .innerJoin(
      fromWarehouses,
      and(
        eq(fromWarehouses.id, stockTransfers.fromWarehouseId),
        eq(fromWarehouses.companyId, stockTransfers.companyId),
      ),
    )
    .innerJoin(
      toWarehouses,
      and(
        eq(toWarehouses.id, stockTransfers.toWarehouseId),
        eq(toWarehouses.companyId, stockTransfers.companyId),
      ),
    );
}

function filterWhere(t: TenantTx, query: TransferExportQuery): SQL | undefined {
  return listWhere(
    spec,
    { q: query.q, status: 'all' },
    inCompany(t),
    query.status === undefined ? undefined : eq(stockTransfers.status, query.status),
    query.fromWarehouseId === undefined
      ? undefined
      : eq(stockTransfers.fromWarehouseId, query.fromWarehouseId),
    query.toWarehouseId === undefined
      ? undefined
      : eq(stockTransfers.toWarehouseId, query.toWarehouseId),
    query.dateFrom === undefined ? undefined : gte(stockTransfers.documentDate, query.dateFrom),
    query.dateTo === undefined ? undefined : lte(stockTransfers.documentDate, query.dateTo),
  );
}

export function listTransfers(
  t: TenantTx,
  query: TransferListQuery,
): Promise<ListPage<TransferHeaderRow>> {
  const where = filterWhere(t, query);
  return listPage(query, {
    rows: (limit, offset) =>
      selectHeaders(t)
        .where(where)
        .orderBy(...listOrderBy(spec, query))
        .limit(limit)
        .offset(offset),
    count: () => t.tx.$count(stockTransfers, where),
  });
}

/** Every header matching the list filters, in list order (export). */
export function allTransfers(
  t: TenantTx,
  query: TransferExportQuery,
): Promise<TransferHeaderRow[]> {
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
export async function findTransfer(
  t: TenantTx,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<TransferHeaderRow | null> {
  const query = selectHeaders(t).where(and(inCompany(t), eq(stockTransfers.id, id)));
  const [row] =
    options.forUpdate === true ? await query.for('update', { of: stockTransfers }) : await query;
  return row ?? null;
}

/** The lines of a document, in line order, with item and unit. */
export function transferLinesOf(t: TenantTx, documentId: string): Promise<TransferLineRow[]> {
  return t.tx
    .select({
      id: stockTransferLines.id,
      lineNo: stockTransferLines.lineNo,
      itemId: stockTransferLines.itemId,
      itemCode: items.code,
      itemName: items.name,
      uomCode: uoms.code,
      uomDecimals: uoms.decimals,
      fromBinId: stockTransferLines.fromBinId,
      fromBinCode: fromBins.code,
      fromBinName: fromBins.name,
      toBinId: stockTransferLines.toBinId,
      toBinCode: toBins.code,
      toBinName: toBins.name,
      qty: stockTransferLines.qty,
    })
    .from(stockTransferLines)
    .innerJoin(
      items,
      and(
        eq(items.id, stockTransferLines.itemId),
        eq(items.companyId, stockTransferLines.companyId),
      ),
    )
    .innerJoin(uoms, and(eq(uoms.id, items.uomId), eq(uoms.companyId, items.companyId)))
    .leftJoin(
      fromBins,
      and(
        eq(fromBins.id, stockTransferLines.fromBinId),
        eq(fromBins.companyId, stockTransferLines.companyId),
      ),
    )
    .leftJoin(
      toBins,
      and(
        eq(toBins.id, stockTransferLines.toBinId),
        eq(toBins.companyId, stockTransferLines.companyId),
      ),
    )
    .where(
      and(
        eq(stockTransferLines.companyId, t.companyId),
        eq(stockTransferLines.documentId, documentId),
      ),
    )
    .orderBy(asc(stockTransferLines.lineNo));
}

export async function insertTransfer(
  t: TenantTx,
  values: TransferHeaderValues,
  userId: string,
): Promise<string> {
  const [row] = await t.tx
    .insert(stockTransfers)
    .values({ ...values, companyId: t.companyId, createdBy: userId, updatedBy: userId })
    .returning({ id: stockTransfers.id });
  if (!row) throw new Error('Stock transfer insert returned no row');
  return row.id;
}

export async function updateTransfer(
  t: TenantTx,
  id: string,
  values: TransferHeaderValues,
  userId: string,
): Promise<void> {
  await t.tx
    .update(stockTransfers)
    .set({ ...values, updatedBy: userId })
    .where(and(inCompany(t), eq(stockTransfers.id, id)));
}

/** Replaces every line of a draft (line numbers 1…n in the given order). */
export async function replaceTransferLines(
  t: TenantTx,
  documentId: string,
  lines: readonly TransferLineValues[],
): Promise<void> {
  await t.tx
    .delete(stockTransferLines)
    .where(
      and(
        eq(stockTransferLines.companyId, t.companyId),
        eq(stockTransferLines.documentId, documentId),
      ),
    );
  if (lines.length === 0) return;
  await t.tx.insert(stockTransferLines).values(
    lines.map((line, index) => ({
      companyId: t.companyId,
      documentId,
      lineNo: index + 1,
      itemId: line.itemId,
      fromBinId: line.fromBinId,
      toBinId: line.toBinId,
      qty: line.qty,
    })),
  );
}

/** Deletes a draft (its lines go with it: `on delete cascade`). */
export async function deleteTransfer(t: TenantTx, id: string): Promise<void> {
  await t.tx.delete(stockTransfers).where(and(inCompany(t), eq(stockTransfers.id, id)));
}

export async function markTransferPosted(
  t: TenantTx,
  id: string,
  number: string,
  userId: string,
): Promise<void> {
  await t.tx
    .update(stockTransfers)
    .set({
      status: 'POSTED',
      number,
      postedAt: sql`now()`,
      postedBy: userId,
      updatedBy: userId,
    })
    .where(and(inCompany(t), eq(stockTransfers.id, id)));
}

export async function markTransferCancelled(
  t: TenantTx,
  id: string,
  userId: string,
): Promise<void> {
  await t.tx
    .update(stockTransfers)
    .set({ status: 'CANCELLED', cancelledAt: sql`now()`, cancelledBy: userId, updatedBy: userId })
    .where(and(inCompany(t), eq(stockTransfers.id, id)));
}
