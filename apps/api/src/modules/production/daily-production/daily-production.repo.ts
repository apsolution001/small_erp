/**
 * Daily Production Entry queries. Every function takes a `TenantTx` and ALSO filters by
 * `t.companyId`; RLS is the second net. Joined masters (shift, the two warehouses, item, unit) are joined
 * on id AND company. Stock is never written here: posting and cancelling go through the core stock
 * service.
 */
import { and, asc, eq, exists, gte, inArray, lte, sql, type SQL } from 'drizzle-orm';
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
  productionEntries,
  productionEntryLines,
  shifts,
  uoms,
  warehouses,
} from '../../../db/schema/index.js';
import type { DocumentStatus } from '../../inventory/stock-document-rules.js';

/** The section of a line, which is also the item type it accepts. */
export type ProductionLineKind = 'FG' | 'RM' | 'SCRAP';

export interface ProductionHeaderValues {
  documentDate: string;
  shiftId: string | null;
  rmWarehouseId: string;
  fgWarehouseId: string;
  notes: string | null;
}

export interface ProductionLineValues {
  kind: ProductionLineKind;
  itemId: string;
  binId: string | null;
  /** Positive decimal text (`"12.5"`). */
  qty: string;
}

export interface ProductionHeaderRow extends ProductionHeaderValues {
  id: string;
  number: string | null;
  status: DocumentStatus;
  shiftName: string | null;
  rmWarehouseCode: string;
  rmWarehouseName: string;
  fgWarehouseCode: string;
  fgWarehouseName: string;
  createdAt: Date;
  updatedAt: Date;
  postedAt: Date | null;
  cancelledAt: Date | null;
}

export interface ProductionLineRow {
  id: string;
  documentId: string;
  kind: ProductionLineKind;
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

export type ProductionSort = 'number' | 'documentDate';

/** Parsed `dailyProductionListQuerySchema`. */
export interface ProductionListQuery {
  page: number;
  pageSize: number;
  q?: string | undefined;
  sort?: ProductionSort | undefined;
  dir: 'asc' | 'desc';
  status?: DocumentStatus | undefined;
  itemId?: string | undefined;
  dateFrom?: string | undefined;
  dateTo?: string | undefined;
}

export type ProductionExportQuery = Omit<ProductionListQuery, 'page' | 'pageSize'>;

const rmWarehouses = alias(warehouses, 'rm_warehouses');
const fgWarehouses = alias(warehouses, 'fg_warehouses');

const headerColumns = {
  id: productionEntries.id,
  number: productionEntries.number,
  documentDate: productionEntries.documentDate,
  // `production_entries_status_ck` keeps it inside the fixed list.
  status: sql<DocumentStatus>`${productionEntries.status}`,
  shiftId: productionEntries.shiftId,
  shiftName: shifts.name,
  notes: productionEntries.notes,
  rmWarehouseId: productionEntries.rmWarehouseId,
  rmWarehouseCode: rmWarehouses.code,
  rmWarehouseName: rmWarehouses.name,
  fgWarehouseId: productionEntries.fgWarehouseId,
  fgWarehouseCode: fgWarehouses.code,
  fgWarehouseName: fgWarehouses.name,
  createdAt: productionEntries.createdAt,
  updatedAt: productionEntries.updatedAt,
  postedAt: productionEntries.postedAt,
  cancelledAt: productionEntries.cancelledAt,
};

const spec = listSpec<ProductionSort>({
  search: [productionEntries.number],
  sort: { number: productionEntries.number, documentDate: productionEntries.documentDate },
  defaultSort: 'documentDate',
  id: productionEntries.id,
  isActive: null,
});

const inCompany = (t: TenantTx) => eq(productionEntries.companyId, t.companyId);

function selectHeaders(t: TenantTx) {
  return t.tx
    .select(headerColumns)
    .from(productionEntries)
    .innerJoin(
      rmWarehouses,
      and(
        eq(rmWarehouses.id, productionEntries.rmWarehouseId),
        eq(rmWarehouses.companyId, productionEntries.companyId),
      ),
    )
    .innerJoin(
      fgWarehouses,
      and(
        eq(fgWarehouses.id, productionEntries.fgWarehouseId),
        eq(fgWarehouses.companyId, productionEntries.companyId),
      ),
    )
    .leftJoin(
      shifts,
      and(
        eq(shifts.id, productionEntries.shiftId),
        eq(shifts.companyId, productionEntries.companyId),
      ),
    );
}

/** Entries with `itemId` on any of their lines (finished good, raw material or scrap). */
function hasItem(t: TenantTx, itemId: string): SQL {
  return exists(
    t.tx
      .select({ one: sql`1` })
      .from(productionEntryLines)
      .where(
        and(
          eq(productionEntryLines.companyId, t.companyId),
          eq(productionEntryLines.documentId, productionEntries.id),
          eq(productionEntryLines.itemId, itemId),
        ),
      ),
  );
}

function filterWhere(t: TenantTx, query: ProductionExportQuery): SQL | undefined {
  return listWhere(
    spec,
    { q: query.q, status: 'all' },
    inCompany(t),
    query.status === undefined ? undefined : eq(productionEntries.status, query.status),
    query.itemId === undefined ? undefined : hasItem(t, query.itemId),
    query.dateFrom === undefined ? undefined : gte(productionEntries.documentDate, query.dateFrom),
    query.dateTo === undefined ? undefined : lte(productionEntries.documentDate, query.dateTo),
  );
}

export function listProductionEntries(
  t: TenantTx,
  query: ProductionListQuery,
): Promise<ListPage<ProductionHeaderRow>> {
  const where = filterWhere(t, query);
  return listPage(query, {
    rows: (limit, offset) =>
      selectHeaders(t)
        .where(where)
        .orderBy(...listOrderBy(spec, query))
        .limit(limit)
        .offset(offset),
    count: () => t.tx.$count(productionEntries, where),
  });
}

/** Every header matching the list filters, in list order (export). */
export function allProductionEntries(
  t: TenantTx,
  query: ProductionExportQuery,
): Promise<ProductionHeaderRow[]> {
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
 * One header of the company, or null. `forUpdate` locks the entry row (only that table) until the
 * transaction ends: every edit, delete, post and cancel of the same entry queues behind it.
 */
export async function findProductionEntry(
  t: TenantTx,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<ProductionHeaderRow | null> {
  const query = selectHeaders(t).where(and(inCompany(t), eq(productionEntries.id, id)));
  const [row] =
    options.forUpdate === true ? await query.for('update', { of: productionEntries }) : await query;
  return row ?? null;
}

/**
 * The lines of the given entries (optionally one section only) with item and unit, ordered by
 * entry, section (FG, RM, SCRAP) and line number. One query for a whole list page.
 */
export function productionLinesOf(
  t: TenantTx,
  documentIds: readonly string[],
  kind?: ProductionLineKind,
): Promise<ProductionLineRow[]> {
  if (documentIds.length === 0) return Promise.resolve([]);
  return t.tx
    .select({
      id: productionEntryLines.id,
      documentId: productionEntryLines.documentId,
      // `production_entry_lines_kind_ck` keeps it FG, RM or SCRAP.
      kind: sql<ProductionLineKind>`${productionEntryLines.kind}`,
      lineNo: productionEntryLines.lineNo,
      itemId: productionEntryLines.itemId,
      itemCode: items.code,
      itemName: items.name,
      uomCode: uoms.code,
      uomDecimals: uoms.decimals,
      binId: productionEntryLines.binId,
      binCode: bins.code,
      binName: bins.name,
      qty: productionEntryLines.qty,
    })
    .from(productionEntryLines)
    .innerJoin(
      items,
      and(
        eq(items.id, productionEntryLines.itemId),
        eq(items.companyId, productionEntryLines.companyId),
      ),
    )
    .innerJoin(uoms, and(eq(uoms.id, items.uomId), eq(uoms.companyId, items.companyId)))
    .leftJoin(
      bins,
      and(
        eq(bins.id, productionEntryLines.binId),
        eq(bins.companyId, productionEntryLines.companyId),
      ),
    )
    .where(
      and(
        eq(productionEntryLines.companyId, t.companyId),
        inArray(productionEntryLines.documentId, [...documentIds]),
        kind === undefined ? undefined : eq(productionEntryLines.kind, kind),
      ),
    )
    .orderBy(
      asc(productionEntryLines.documentId),
      // FG, RM, SCRAP: the order of the sections on the screen.
      sql`array_position(array['FG', 'RM', 'SCRAP'], ${productionEntryLines.kind})`,
      asc(productionEntryLines.lineNo),
    );
}

export async function insertProductionEntry(
  t: TenantTx,
  values: ProductionHeaderValues,
  userId: string,
): Promise<string> {
  const [row] = await t.tx
    .insert(productionEntries)
    .values({ ...values, companyId: t.companyId, createdBy: userId, updatedBy: userId })
    .returning({ id: productionEntries.id });
  if (!row) throw new Error('Production entry insert returned no row');
  return row.id;
}

export async function updateProductionEntry(
  t: TenantTx,
  id: string,
  values: ProductionHeaderValues,
  userId: string,
): Promise<void> {
  await t.tx
    .update(productionEntries)
    .set({ ...values, updatedBy: userId })
    .where(and(inCompany(t), eq(productionEntries.id, id)));
}

/**
 * Replaces every line of a draft. Line numbers run 1…n per section, in the given order of that
 * section's lines.
 */
export async function replaceProductionLines(
  t: TenantTx,
  documentId: string,
  lines: readonly ProductionLineValues[],
): Promise<void> {
  await t.tx
    .delete(productionEntryLines)
    .where(
      and(
        eq(productionEntryLines.companyId, t.companyId),
        eq(productionEntryLines.documentId, documentId),
      ),
    );
  if (lines.length === 0) return;
  const next: Record<ProductionLineKind, number> = { FG: 0, RM: 0, SCRAP: 0 };
  await t.tx.insert(productionEntryLines).values(
    lines.map((line) => {
      next[line.kind] += 1;
      return {
        companyId: t.companyId,
        documentId,
        kind: line.kind,
        lineNo: next[line.kind],
        itemId: line.itemId,
        binId: line.binId,
        qty: line.qty,
      };
    }),
  );
}

/** Deletes a draft (its lines go with it: `on delete cascade`). */
export async function deleteProductionEntry(t: TenantTx, id: string): Promise<void> {
  await t.tx.delete(productionEntries).where(and(inCompany(t), eq(productionEntries.id, id)));
}

export async function markProductionPosted(
  t: TenantTx,
  id: string,
  number: string,
  userId: string,
): Promise<void> {
  await t.tx
    .update(productionEntries)
    .set({
      status: 'POSTED',
      number,
      postedAt: sql`now()`,
      postedBy: userId,
      updatedBy: userId,
    })
    .where(and(inCompany(t), eq(productionEntries.id, id)));
}

export async function markProductionCancelled(
  t: TenantTx,
  id: string,
  userId: string,
): Promise<void> {
  await t.tx
    .update(productionEntries)
    .set({ status: 'CANCELLED', cancelledAt: sql`now()`, cancelledBy: userId, updatedBy: userId })
    .where(and(inCompany(t), eq(productionEntries.id, id)));
}
