/**
 * Goods receipt (GRN) queries. Every function takes a `TenantTx` and ALSO filters by
 * `t.companyId` (RLS is the second net). Supplier and warehouse are INNER joins (always set, same
 * company, checked on save); the purchase order is a LEFT join (optional). Every join states the
 * company condition itself (foreign keys skip RLS).
 */
import { and, asc, count, eq, exists, gt, gte, lte, ne, sql, type SQL } from 'drizzle-orm';
import {
  bins,
  goodsReceiptLines,
  goodsReceipts,
  items,
  purchaseOrders,
  purchaseReturns,
  stockBalances,
  suppliers,
  uoms,
  warehouses,
} from '../../../db/schema/index.js';
import {
  allRows,
  listOrderBy,
  listPage,
  listSpec,
  searchCondition,
  type ListPage,
} from '../../../core/list/list-page.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import {
  lineUnitValuesOf,
  type LineUnitRow,
  type LineUnitValues,
} from '../../documents/line-units.js';
import { enteredUomJoin, enteredUoms, lineUnitColumns } from '../../documents/line-units.repo.js';

// ---------- rows ----------

export interface GoodsReceiptHeaderRow {
  id: string;
  number: string | null;
  documentDate: string;
  /** Guarded by `goods_receipts_status_ck`. */
  status: string;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
  postedAt: Date | null;
  cancelledAt: Date | null;
  supplierId: string;
  supplierCode: string;
  supplierName: string;
  supplierStateCode: string;
  purchaseOrderId: string | null;
  purchaseOrderNumber: string | null;
  warehouseId: string;
  warehouseCode: string;
  warehouseName: string;
  supplierDocNo: string | null;
}

export interface GoodsReceiptLineRow extends LineUnitRow {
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
  returnedQty: string;
  purchaseOrderLineId: string | null;
}

export interface GoodsReceiptHeaderValues {
  supplierId: string;
  purchaseOrderId: string | null;
  documentDate: string;
  warehouseId: string;
  supplierDocNo: string | null;
  notes: string | null;
}

export interface GoodsReceiptLineValues extends LineUnitValues {
  itemId: string;
  binId: string | null;
  purchaseOrderLineId: string | null;
}

export type GoodsReceiptSort = 'number' | 'documentDate';

export interface GoodsReceiptListQuery {
  page: number;
  pageSize: number;
  q?: string | undefined;
  sort?: GoodsReceiptSort | undefined;
  dir: 'asc' | 'desc';
  status?: string | undefined;
  supplierId?: string | undefined;
  purchaseOrderId?: string | undefined;
  returnable?: 'true' | undefined;
  dateFrom?: string | undefined;
  dateTo?: string | undefined;
}
export type GoodsReceiptExportQuery = Omit<GoodsReceiptListQuery, 'page' | 'pageSize'>;

// ---------- reads ----------

const headerColumns = {
  id: goodsReceipts.id,
  number: goodsReceipts.number,
  documentDate: goodsReceipts.documentDate,
  status: goodsReceipts.status,
  notes: goodsReceipts.notes,
  createdAt: goodsReceipts.createdAt,
  updatedAt: goodsReceipts.updatedAt,
  postedAt: goodsReceipts.postedAt,
  cancelledAt: goodsReceipts.cancelledAt,
  supplierId: goodsReceipts.supplierId,
  supplierCode: suppliers.code,
  supplierName: suppliers.name,
  supplierStateCode: suppliers.stateCode,
  purchaseOrderId: goodsReceipts.purchaseOrderId,
  purchaseOrderNumber: purchaseOrders.number,
  warehouseId: goodsReceipts.warehouseId,
  warehouseCode: warehouses.code,
  warehouseName: warehouses.name,
  supplierDocNo: goodsReceipts.supplierDocNo,
};

const inCompany = (t: TenantTx) => eq(goodsReceipts.companyId, t.companyId);
const sameCompanySupplier = (t: TenantTx) =>
  and(eq(suppliers.id, goodsReceipts.supplierId), eq(suppliers.companyId, t.companyId));
const sameCompanyWarehouse = (t: TenantTx) =>
  and(eq(warehouses.id, goodsReceipts.warehouseId), eq(warehouses.companyId, t.companyId));
const sameCompanyOrder = (t: TenantTx) =>
  and(
    eq(purchaseOrders.id, goodsReceipts.purchaseOrderId),
    eq(purchaseOrders.companyId, t.companyId),
  );

function selectHeaders(t: TenantTx) {
  return t.tx
    .select(headerColumns)
    .from(goodsReceipts)
    .innerJoin(suppliers, sameCompanySupplier(t))
    .innerJoin(warehouses, sameCompanyWarehouse(t))
    .leftJoin(purchaseOrders, sameCompanyOrder(t));
}

const spec = listSpec<GoodsReceiptSort>({
  search: [goodsReceipts.number, suppliers.name],
  sort: { number: goodsReceipts.number, documentDate: goodsReceipts.documentDate },
  defaultSort: 'documentDate',
  id: goodsReceipts.id,
  isActive: null,
});

/**
 * A POSTED receipt with at least one line that has something left to return AND whose item is in
 * stock in the receipt's warehouse (any bin): a return takes the goods out of that warehouse, so
 * without stock it could never be posted. Every receipt it keeps answers `GET :id/returnable` with
 * at least one line; that read itself does not look at stock.
 */
function isReturnable(t: TenantTx): SQL | undefined {
  const itemInStock = t.tx
    .select({ one: sql`1` })
    .from(stockBalances)
    .where(
      and(
        eq(stockBalances.companyId, t.companyId),
        eq(stockBalances.itemId, goodsReceiptLines.itemId),
        eq(stockBalances.warehouseId, goodsReceipts.warehouseId),
        gt(stockBalances.qty, '0'),
      ),
    );
  const lineLeft = t.tx
    .select({ one: sql`1` })
    .from(goodsReceiptLines)
    .where(
      and(
        eq(goodsReceiptLines.companyId, t.companyId),
        eq(goodsReceiptLines.documentId, goodsReceipts.id),
        gt(goodsReceiptLines.qty, goodsReceiptLines.returnedQty),
        exists(itemInStock),
      ),
    );
  return and(eq(goodsReceipts.status, 'POSTED'), exists(lineLeft));
}

function listFilter(t: TenantTx, query: GoodsReceiptExportQuery): SQL | undefined {
  return and(
    inCompany(t),
    searchCondition(spec.search, query.q),
    query.status === undefined ? undefined : eq(goodsReceipts.status, query.status),
    query.supplierId === undefined ? undefined : eq(goodsReceipts.supplierId, query.supplierId),
    query.purchaseOrderId === undefined
      ? undefined
      : eq(goodsReceipts.purchaseOrderId, query.purchaseOrderId),
    query.dateFrom === undefined ? undefined : gte(goodsReceipts.documentDate, query.dateFrom),
    query.dateTo === undefined ? undefined : lte(goodsReceipts.documentDate, query.dateTo),
    query.returnable === undefined ? undefined : isReturnable(t),
  );
}

function pageOf(t: TenantTx, where: SQL | undefined, query: GoodsReceiptExportQuery) {
  return (limit: number, offset: number): Promise<GoodsReceiptHeaderRow[]> =>
    selectHeaders(t)
      .where(where)
      .orderBy(...listOrderBy(spec, query))
      .limit(limit)
      .offset(offset);
}

export function listGoodsReceipts(
  t: TenantTx,
  query: GoodsReceiptListQuery,
): Promise<ListPage<GoodsReceiptHeaderRow>> {
  const where = listFilter(t, query);
  return listPage(query, {
    rows: pageOf(t, where, query),
    // The search also matches the supplier's name, so the count runs over the same join.
    count: async () => {
      const [row] = await t.tx
        .select({ total: count() })
        .from(goodsReceipts)
        .innerJoin(suppliers, sameCompanySupplier(t))
        .where(where);
      return row?.total ?? 0;
    },
  });
}

/** Every row matching the list filters, in list order (export). */
export function allGoodsReceipts(
  t: TenantTx,
  query: GoodsReceiptExportQuery,
): Promise<GoodsReceiptHeaderRow[]> {
  return allRows(pageOf(t, listFilter(t, query), query));
}

/** One GRN header of the company, or null. `forUpdate` locks the GRN row only. */
export async function findGoodsReceipt(
  t: TenantTx,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<GoodsReceiptHeaderRow | null> {
  const query = selectHeaders(t).where(and(inCompany(t), eq(goodsReceipts.id, id)));
  const [row] =
    options.forUpdate === true ? await query.for('update', { of: goodsReceipts }) : await query;
  return row ?? null;
}

/** The GRN's lines with their items and units, in line order. */
export function findGoodsReceiptLines(
  t: TenantTx,
  documentId: string,
): Promise<GoodsReceiptLineRow[]> {
  return t.tx
    .select({
      id: goodsReceiptLines.id,
      lineNo: goodsReceiptLines.lineNo,
      itemId: goodsReceiptLines.itemId,
      itemCode: items.code,
      itemName: items.name,
      uomCode: uoms.code,
      uomDecimals: uoms.decimals,
      binId: goodsReceiptLines.binId,
      binCode: bins.code,
      binName: bins.name,
      ...lineUnitColumns(goodsReceiptLines),
      returnedQty: goodsReceiptLines.returnedQty,
      purchaseOrderLineId: goodsReceiptLines.purchaseOrderLineId,
    })
    .from(goodsReceiptLines)
    .innerJoin(items, and(eq(items.id, goodsReceiptLines.itemId), eq(items.companyId, t.companyId)))
    .innerJoin(uoms, and(eq(uoms.id, items.uomId), eq(uoms.companyId, t.companyId)))
    .innerJoin(enteredUoms, enteredUomJoin(t, goodsReceiptLines))
    .leftJoin(bins, and(eq(bins.id, goodsReceiptLines.binId), eq(bins.companyId, t.companyId)))
    .where(
      and(
        eq(goodsReceiptLines.companyId, t.companyId),
        eq(goodsReceiptLines.documentId, documentId),
      ),
    )
    .orderBy(asc(goodsReceiptLines.lineNo));
}

// ---------- draft writes ----------

export async function insertGoodsReceipt(
  t: TenantTx,
  values: GoodsReceiptHeaderValues,
  userId: string,
): Promise<string> {
  const [row] = await t.tx
    .insert(goodsReceipts)
    .values({ ...values, companyId: t.companyId, createdBy: userId, updatedBy: userId })
    .returning({ id: goodsReceipts.id });
  if (!row) throw new Error('Goods receipt insert returned no row');
  return row.id;
}

export async function updateGoodsReceiptHeader(
  t: TenantTx,
  id: string,
  values: GoodsReceiptHeaderValues,
  userId: string,
): Promise<void> {
  const [row] = await t.tx
    .update(goodsReceipts)
    .set({ ...values, updatedBy: userId })
    .where(and(inCompany(t), eq(goodsReceipts.id, id)))
    .returning({ id: goodsReceipts.id });
  if (!row) throw new Error(`Goods receipt ${id} vanished inside its own transaction`);
}

/** Replaces every line of a draft (line numbers 1…n in the given order). */
export async function replaceGoodsReceiptLines(
  t: TenantTx,
  documentId: string,
  lines: readonly GoodsReceiptLineValues[],
): Promise<void> {
  await t.tx
    .delete(goodsReceiptLines)
    .where(
      and(
        eq(goodsReceiptLines.companyId, t.companyId),
        eq(goodsReceiptLines.documentId, documentId),
      ),
    );
  if (lines.length === 0) return;
  await t.tx.insert(goodsReceiptLines).values(
    lines.map((line, index) => ({
      companyId: t.companyId,
      documentId,
      lineNo: index + 1,
      itemId: line.itemId,
      binId: line.binId,
      ...lineUnitValuesOf(line),
      purchaseOrderLineId: line.purchaseOrderLineId,
    })),
  );
}

/** Deletes a draft (its lines go with it: `on delete cascade`). */
export async function deleteGoodsReceiptRow(t: TenantTx, id: string): Promise<void> {
  await t.tx.delete(goodsReceipts).where(and(inCompany(t), eq(goodsReceipts.id, id)));
}

export async function markGoodsReceiptPosted(
  t: TenantTx,
  id: string,
  number: string,
  userId: string,
): Promise<void> {
  await t.tx
    .update(goodsReceipts)
    .set({ number, status: 'POSTED', postedAt: sql`now()`, postedBy: userId, updatedBy: userId })
    .where(and(inCompany(t), eq(goodsReceipts.id, id)));
}

export async function markGoodsReceiptCancelled(
  t: TenantTx,
  id: string,
  userId: string,
): Promise<void> {
  await t.tx
    .update(goodsReceipts)
    .set({ status: 'CANCELLED', cancelledAt: sql`now()`, cancelledBy: userId, updatedBy: userId })
    .where(and(inCompany(t), eq(goodsReceipts.id, id)));
}

// ---------- documents that refer to a GRN ----------

export interface GoodsReceiptReferrer {
  kind: 'purchaseReturn' | 'purchaseBill';
  number: string | null;
}

/**
 * The first non-cancelled purchase return or purchase bill (draft or posted) that refers to the
 * GRN: a return by `goods_receipt_id`, a bill through its GRN list or one of its lines. Null when
 * there is none. Called after the GRN row is locked (see `goods-receipt-reference.ts`).
 */
export async function findGoodsReceiptReferrer(
  t: TenantTx,
  goodsReceiptId: string,
): Promise<GoodsReceiptReferrer | null> {
  const [purchaseReturn] = await t.tx
    .select({ number: purchaseReturns.number })
    .from(purchaseReturns)
    .where(
      and(
        eq(purchaseReturns.companyId, t.companyId),
        eq(purchaseReturns.goodsReceiptId, goodsReceiptId),
        ne(purchaseReturns.status, 'CANCELLED'),
      ),
    )
    .limit(1);
  if (purchaseReturn) return { kind: 'purchaseReturn', number: purchaseReturn.number };

  // Plain SQL with aliases: every column is qualified, so nothing inside the EXISTS can bind to
  // the wrong table.
  const [bill] = await t.tx.execute<{ number: string | null }>(sql`
    select b.number
      from purchase_bills b
     where b.company_id = ${t.companyId}
       and b.status <> 'CANCELLED'
       and (exists (select 1 from purchase_bill_goods_receipts x
                     where x.purchase_bill_id = b.id
                       and x.company_id = ${t.companyId}
                       and x.goods_receipt_id = ${goodsReceiptId})
         or exists (select 1 from purchase_bill_lines bl
                      join goods_receipt_lines gl on gl.id = bl.goods_receipt_line_id
                     where bl.document_id = b.id
                       and bl.company_id = ${t.companyId}
                       and gl.company_id = ${t.companyId}
                       and gl.document_id = ${goodsReceiptId}))
     limit 1`);
  return bill ? { kind: 'purchaseBill', number: bill.number } : null;
}
