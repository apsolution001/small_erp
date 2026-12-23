/**
 * Purchase return queries. Every function takes a `TenantTx` and ALSO filters by `t.companyId`
 * (RLS is the second net); joined rows are limited to the same company.
 */
import { and, asc, count, eq, gte, lte, sql, type SQL } from 'drizzle-orm';
import {
  bins,
  goodsReceipts,
  items,
  purchaseReturnLines,
  purchaseReturns,
  suppliers,
  uoms,
  warehouses,
} from '../../../db/schema/index.js';
import {
  allRows,
  listOrderBy,
  listPage,
  listSpec,
  listWhere,
  type ListPage,
} from '../../../core/list/list-page.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { type LineUnitRow, type LineUnitValues } from '../../documents/line-units.js';
import { enteredUomJoin, enteredUoms, lineUnitColumns } from '../../documents/line-units.repo.js';

export type DocumentStatus = 'DRAFT' | 'POSTED' | 'CANCELLED';
export type ReturnSort = 'number' | 'documentDate';

/** Parsed `purchaseReturnListQuerySchema`. */
export interface ReturnListQuery {
  page: number;
  pageSize: number;
  q?: string | undefined;
  sort?: ReturnSort | undefined;
  dir: 'asc' | 'desc';
  dateFrom?: string | undefined;
  dateTo?: string | undefined;
  status?: DocumentStatus | undefined;
  supplierId?: string | undefined;
}

export type ReturnExportQuery = Omit<ReturnListQuery, 'page' | 'pageSize'>;

/** The header columns a draft save writes (supplier and warehouse copied from the GRN). */
export interface ReturnHeaderValues {
  goodsReceiptId: string;
  supplierId: string;
  warehouseId: string;
  documentDate: string;
  reason: string | null;
  notes: string | null;
}

export interface ReturnLineValues extends LineUnitValues {
  goodsReceiptLineId: string;
  itemId: string;
  binId: string | null;
}

export interface ReturnRow extends ReturnHeaderValues {
  id: string;
  number: string | null;
  status: DocumentStatus;
  supplierCode: string;
  supplierName: string;
  supplierStateCode: string;
  goodsReceiptNumber: string | null;
  warehouseCode: string;
  warehouseName: string;
  createdAt: Date;
  updatedAt: Date;
  postedAt: Date | null;
  cancelledAt: Date | null;
}

export interface ReturnLineRow extends ReturnLineValues, LineUnitRow {
  id: string;
  lineNo: number;
  itemCode: string;
  itemName: string;
  uomCode: string;
  uomDecimals: number;
  binCode: string | null;
  binName: string | null;
}

const columns = {
  id: purchaseReturns.id,
  number: purchaseReturns.number,
  // `purchase_returns_status_ck` keeps it inside the fixed list.
  status: sql<DocumentStatus>`${purchaseReturns.status}`,
  documentDate: purchaseReturns.documentDate,
  notes: purchaseReturns.notes,
  reason: purchaseReturns.reason,
  goodsReceiptId: purchaseReturns.goodsReceiptId,
  goodsReceiptNumber: goodsReceipts.number,
  supplierId: purchaseReturns.supplierId,
  supplierCode: suppliers.code,
  supplierName: suppliers.name,
  supplierStateCode: suppliers.stateCode,
  warehouseId: purchaseReturns.warehouseId,
  warehouseCode: warehouses.code,
  warehouseName: warehouses.name,
  createdAt: purchaseReturns.createdAt,
  updatedAt: purchaseReturns.updatedAt,
  postedAt: purchaseReturns.postedAt,
  cancelledAt: purchaseReturns.cancelledAt,
};

const spec = listSpec<ReturnSort>({
  search: [purchaseReturns.number, suppliers.name, goodsReceipts.number],
  sort: { number: purchaseReturns.number, documentDate: purchaseReturns.documentDate },
  defaultSort: 'documentDate',
  id: purchaseReturns.id,
  isActive: null,
});

const inCompany = (t: TenantTx) => eq(purchaseReturns.companyId, t.companyId);

const supplierJoin = (t: TenantTx) =>
  and(eq(suppliers.id, purchaseReturns.supplierId), eq(suppliers.companyId, t.companyId));
const goodsReceiptJoin = (t: TenantTx) =>
  and(
    eq(goodsReceipts.id, purchaseReturns.goodsReceiptId),
    eq(goodsReceipts.companyId, t.companyId),
  );

function selectReturns(t: TenantTx) {
  return t.tx
    .select(columns)
    .from(purchaseReturns)
    .innerJoin(suppliers, supplierJoin(t))
    .innerJoin(goodsReceipts, goodsReceiptJoin(t))
    .innerJoin(
      warehouses,
      and(eq(warehouses.id, purchaseReturns.warehouseId), eq(warehouses.companyId, t.companyId)),
    );
}

function filterWhere(t: TenantTx, query: ReturnExportQuery): SQL | undefined {
  return listWhere(
    spec,
    { q: query.q, status: 'all' },
    inCompany(t),
    query.status === undefined ? undefined : eq(purchaseReturns.status, query.status),
    query.supplierId === undefined ? undefined : eq(purchaseReturns.supplierId, query.supplierId),
    query.dateFrom === undefined ? undefined : gte(purchaseReturns.documentDate, query.dateFrom),
    query.dateTo === undefined ? undefined : lte(purchaseReturns.documentDate, query.dateTo),
  );
}

export function listReturns(t: TenantTx, query: ReturnListQuery): Promise<ListPage<ReturnRow>> {
  const where = filterWhere(t, query);
  return listPage(query, {
    rows: (limit, offset) =>
      selectReturns(t)
        .where(where)
        .orderBy(...listOrderBy(spec, query))
        .limit(limit)
        .offset(offset),
    count: async () => {
      // The search may hit the supplier name or GRN number: the count joins both.
      const [row] = await t.tx
        .select({ total: count() })
        .from(purchaseReturns)
        .innerJoin(suppliers, supplierJoin(t))
        .innerJoin(goodsReceipts, goodsReceiptJoin(t))
        .where(where);
      return row?.total ?? 0;
    },
  });
}

/** Every row matching the list filters, in list order (export). */
export function allReturns(t: TenantTx, query: ReturnExportQuery): Promise<ReturnRow[]> {
  const where = filterWhere(t, query);
  return allRows((limit, offset) =>
    selectReturns(t)
      .where(where)
      .orderBy(...listOrderBy(spec, query))
      .limit(limit)
      .offset(offset),
  );
}

/** One return, or null. `forUpdate` locks the return row only. */
export async function findReturn(
  t: TenantTx,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<ReturnRow | null> {
  const query = selectReturns(t).where(and(inCompany(t), eq(purchaseReturns.id, id)));
  const [row] =
    options.forUpdate === true ? await query.for('update', { of: purchaseReturns }) : await query;
  return row ?? null;
}

export function returnLines(t: TenantTx, returnId: string): Promise<ReturnLineRow[]> {
  return t.tx
    .select({
      id: purchaseReturnLines.id,
      lineNo: purchaseReturnLines.lineNo,
      goodsReceiptLineId: purchaseReturnLines.goodsReceiptLineId,
      itemId: purchaseReturnLines.itemId,
      itemCode: items.code,
      itemName: items.name,
      uomCode: uoms.code,
      uomDecimals: uoms.decimals,
      binId: purchaseReturnLines.binId,
      binCode: bins.code,
      binName: bins.name,
      ...lineUnitColumns(purchaseReturnLines),
    })
    .from(purchaseReturnLines)
    .innerJoin(
      items,
      and(eq(items.id, purchaseReturnLines.itemId), eq(items.companyId, t.companyId)),
    )
    .innerJoin(uoms, and(eq(uoms.id, items.uomId), eq(uoms.companyId, t.companyId)))
    .innerJoin(enteredUoms, enteredUomJoin(t, purchaseReturnLines))
    .leftJoin(bins, and(eq(bins.id, purchaseReturnLines.binId), eq(bins.companyId, t.companyId)))
    .where(
      and(
        eq(purchaseReturnLines.companyId, t.companyId),
        eq(purchaseReturnLines.documentId, returnId),
      ),
    )
    .orderBy(asc(purchaseReturnLines.lineNo));
}

export async function insertReturn(
  t: TenantTx,
  values: ReturnHeaderValues,
  userId: string,
): Promise<string> {
  const [row] = await t.tx
    .insert(purchaseReturns)
    .values({ ...values, companyId: t.companyId, createdBy: userId, updatedBy: userId })
    .returning({ id: purchaseReturns.id });
  if (!row) throw new Error('Purchase return insert returned no row');
  return row.id;
}

export async function updateReturn(
  t: TenantTx,
  id: string,
  values: ReturnHeaderValues,
  userId: string,
): Promise<void> {
  const updated = await t.tx
    .update(purchaseReturns)
    .set({ ...values, updatedBy: userId })
    .where(and(inCompany(t), eq(purchaseReturns.id, id)))
    .returning({ id: purchaseReturns.id });
  if (updated.length === 0)
    throw new Error(`Purchase return ${id} vanished inside its transaction`);
}

/** Replaces a draft's lines (full input on every save). */
export async function replaceReturnLines(
  t: TenantTx,
  returnId: string,
  lines: readonly ReturnLineValues[],
): Promise<void> {
  await t.tx
    .delete(purchaseReturnLines)
    .where(
      and(
        eq(purchaseReturnLines.companyId, t.companyId),
        eq(purchaseReturnLines.documentId, returnId),
      ),
    );
  await t.tx.insert(purchaseReturnLines).values(
    lines.map((line, index) => ({
      ...line,
      companyId: t.companyId,
      documentId: returnId,
      lineNo: index + 1,
    })),
  );
}

/** Deletes a draft (its lines go with it: `ON DELETE CASCADE`). */
export async function deleteReturn(t: TenantTx, id: string): Promise<void> {
  const deleted = await t.tx
    .delete(purchaseReturns)
    .where(and(inCompany(t), eq(purchaseReturns.id, id)))
    .returning({ id: purchaseReturns.id });
  if (deleted.length === 0)
    throw new Error(`Purchase return ${id} vanished inside its transaction`);
}

export async function markReturnPosted(
  t: TenantTx,
  id: string,
  number: string,
  userId: string,
): Promise<void> {
  const updated = await t.tx
    .update(purchaseReturns)
    .set({ status: 'POSTED', number, postedAt: new Date(), postedBy: userId, updatedBy: userId })
    .where(and(inCompany(t), eq(purchaseReturns.id, id), eq(purchaseReturns.status, 'DRAFT')))
    .returning({ id: purchaseReturns.id });
  if (updated.length === 0) throw new Error(`Purchase return ${id} is no longer a draft`);
}

export async function markReturnCancelled(t: TenantTx, id: string, userId: string): Promise<void> {
  const updated = await t.tx
    .update(purchaseReturns)
    .set({ status: 'CANCELLED', cancelledAt: new Date(), cancelledBy: userId, updatedBy: userId })
    .where(and(inCompany(t), eq(purchaseReturns.id, id), eq(purchaseReturns.status, 'POSTED')))
    .returning({ id: purchaseReturns.id });
  if (updated.length === 0) throw new Error(`Purchase return ${id} is no longer posted`);
}
