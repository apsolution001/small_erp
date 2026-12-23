/**
 * Purchase bill queries. Every function takes a `TenantTx` and ALSO filters by `t.companyId` (RLS
 * is the second net); joined masters are limited to the same company, so a row can never show
 * another company's supplier, PO, term or GRN.
 *
 * A list page reads its rows, then the GRNs of those bills in ONE query (no N+1).
 */
import { and, asc, count, eq, gte, inArray, lte, sql, type SQL } from 'drizzle-orm';
import {
  goodsReceipts,
  items,
  paymentTerms,
  purchaseBillGoodsReceipts,
  purchaseBillLines,
  purchaseBills,
  purchaseOrders,
  suppliers,
  uoms,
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
export type TaxMode = 'INTRA' | 'INTER';
export type BillSort = 'number' | 'documentDate' | 'dueDate' | 'grandTotal';

/** Parsed `purchaseBillListQuerySchema`. */
export interface BillListQuery {
  page: number;
  pageSize: number;
  q?: string | undefined;
  sort?: BillSort | undefined;
  dir: 'asc' | 'desc';
  dateFrom?: string | undefined;
  dateTo?: string | undefined;
  status?: DocumentStatus | undefined;
  supplierId?: string | undefined;
}

export type BillExportQuery = Omit<BillListQuery, 'page' | 'pageSize'>;

export interface BillTotals {
  taxMode: TaxMode;
  taxableTotal: string;
  cgstTotal: string;
  sgstTotal: string;
  igstTotal: string;
  grandTotal: string;
}

/** The header columns a draft save writes. */
export interface BillHeaderValues extends BillTotals {
  supplierId: string;
  purchaseOrderId: string | null;
  supplierBillNo: string;
  supplierBillDate: string;
  documentDate: string;
  dueDate: string | null;
  paymentTermId: string | null;
  notes: string | null;
}

export interface BillLineValues extends LineUnitValues {
  itemId: string;
  rate: string;
  discountPct: string;
  gstRate: string;
  taxableAmount: string;
  cgstAmount: string;
  sgstAmount: string;
  igstAmount: string;
  lineTotal: string;
  goodsReceiptLineId: string | null;
}

export interface BillRow extends BillHeaderValues {
  id: string;
  number: string | null;
  status: DocumentStatus;
  supplierCode: string;
  supplierName: string;
  supplierStateCode: string;
  purchaseOrderNumber: string | null;
  paymentTermName: string | null;
  /** Settled by posted payments (accounts/payment keeps it). */
  paidAmount: string;
  createdAt: Date;
  updatedAt: Date;
  postedAt: Date | null;
  cancelledAt: Date | null;
}

export interface BillLineRow extends BillLineValues, LineUnitRow {
  id: string;
  lineNo: number;
  itemCode: string;
  itemName: string;
  uomCode: string;
  uomDecimals: number;
}

export interface GoodsReceiptLink {
  id: string;
  number: string;
}

const columns = {
  id: purchaseBills.id,
  number: purchaseBills.number,
  // `purchase_bills_status_ck` / `_tax_mode_ck` keep these inside the fixed lists.
  status: sql<DocumentStatus>`${purchaseBills.status}`,
  documentDate: purchaseBills.documentDate,
  notes: purchaseBills.notes,
  supplierId: purchaseBills.supplierId,
  supplierCode: suppliers.code,
  supplierName: suppliers.name,
  supplierStateCode: suppliers.stateCode,
  purchaseOrderId: purchaseBills.purchaseOrderId,
  purchaseOrderNumber: purchaseOrders.number,
  supplierBillNo: purchaseBills.supplierBillNo,
  supplierBillDate: purchaseBills.supplierBillDate,
  dueDate: purchaseBills.dueDate,
  paymentTermId: purchaseBills.paymentTermId,
  paymentTermName: paymentTerms.name,
  taxMode: sql<TaxMode>`${purchaseBills.taxMode}`,
  taxableTotal: purchaseBills.taxableTotal,
  cgstTotal: purchaseBills.cgstTotal,
  sgstTotal: purchaseBills.sgstTotal,
  igstTotal: purchaseBills.igstTotal,
  grandTotal: purchaseBills.grandTotal,
  paidAmount: purchaseBills.paidAmount,
  createdAt: purchaseBills.createdAt,
  updatedAt: purchaseBills.updatedAt,
  postedAt: purchaseBills.postedAt,
  cancelledAt: purchaseBills.cancelledAt,
};

const spec = listSpec<BillSort>({
  search: [purchaseBills.number, purchaseBills.supplierBillNo, suppliers.name],
  sort: {
    number: purchaseBills.number,
    documentDate: purchaseBills.documentDate,
    dueDate: purchaseBills.dueDate,
    grandTotal: purchaseBills.grandTotal,
  },
  defaultSort: 'documentDate',
  id: purchaseBills.id,
  isActive: null,
});

const inCompany = (t: TenantTx) => eq(purchaseBills.companyId, t.companyId);

/** The supplier join every bill read uses (inner: a bill always has its supplier). */
const supplierJoin = (t: TenantTx) =>
  and(eq(suppliers.id, purchaseBills.supplierId), eq(suppliers.companyId, t.companyId));

function selectBills(t: TenantTx) {
  return t.tx
    .select(columns)
    .from(purchaseBills)
    .innerJoin(suppliers, supplierJoin(t))
    .leftJoin(
      purchaseOrders,
      and(
        eq(purchaseOrders.id, purchaseBills.purchaseOrderId),
        eq(purchaseOrders.companyId, t.companyId),
      ),
    )
    .leftJoin(
      paymentTerms,
      and(
        eq(paymentTerms.id, purchaseBills.paymentTermId),
        eq(paymentTerms.companyId, t.companyId),
      ),
    );
}

function filterWhere(t: TenantTx, query: BillExportQuery): SQL | undefined {
  return listWhere(
    spec,
    { q: query.q, status: 'all' },
    inCompany(t),
    query.status === undefined ? undefined : eq(purchaseBills.status, query.status),
    query.supplierId === undefined ? undefined : eq(purchaseBills.supplierId, query.supplierId),
    query.dateFrom === undefined ? undefined : gte(purchaseBills.documentDate, query.dateFrom),
    query.dateTo === undefined ? undefined : lte(purchaseBills.documentDate, query.dateTo),
  );
}

export function listBills(t: TenantTx, query: BillListQuery): Promise<ListPage<BillRow>> {
  const where = filterWhere(t, query);
  return listPage(query, {
    rows: (limit, offset) =>
      selectBills(t)
        .where(where)
        .orderBy(...listOrderBy(spec, query))
        .limit(limit)
        .offset(offset),
    count: async () => {
      // The search may hit the supplier name, so the count joins the supplier too.
      const [row] = await t.tx
        .select({ total: count() })
        .from(purchaseBills)
        .innerJoin(suppliers, supplierJoin(t))
        .where(where);
      return row?.total ?? 0;
    },
  });
}

/** Every row matching the list filters, in list order (export). */
export function allBills(t: TenantTx, query: BillExportQuery): Promise<BillRow[]> {
  const where = filterWhere(t, query);
  return allRows((limit, offset) =>
    selectBills(t)
      .where(where)
      .orderBy(...listOrderBy(spec, query))
      .limit(limit)
      .offset(offset),
  );
}

/** One bill, or null. `forUpdate` locks the bill row only (`FOR UPDATE OF purchase_bills`). */
export async function findBill(
  t: TenantTx,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<BillRow | null> {
  const query = selectBills(t).where(and(inCompany(t), eq(purchaseBills.id, id)));
  const [row] =
    options.forUpdate === true ? await query.for('update', { of: purchaseBills }) : await query;
  return row ?? null;
}

export function billLines(t: TenantTx, billId: string): Promise<BillLineRow[]> {
  return t.tx
    .select({
      id: purchaseBillLines.id,
      lineNo: purchaseBillLines.lineNo,
      itemId: purchaseBillLines.itemId,
      itemCode: items.code,
      itemName: items.name,
      uomCode: uoms.code,
      uomDecimals: uoms.decimals,
      ...lineUnitColumns(purchaseBillLines),
      rate: purchaseBillLines.rate,
      discountPct: purchaseBillLines.discountPct,
      gstRate: purchaseBillLines.gstRate,
      taxableAmount: purchaseBillLines.taxableAmount,
      cgstAmount: purchaseBillLines.cgstAmount,
      sgstAmount: purchaseBillLines.sgstAmount,
      igstAmount: purchaseBillLines.igstAmount,
      lineTotal: purchaseBillLines.lineTotal,
      goodsReceiptLineId: purchaseBillLines.goodsReceiptLineId,
    })
    .from(purchaseBillLines)
    .innerJoin(items, and(eq(items.id, purchaseBillLines.itemId), eq(items.companyId, t.companyId)))
    .innerJoin(uoms, and(eq(uoms.id, items.uomId), eq(uoms.companyId, t.companyId)))
    .innerJoin(enteredUoms, enteredUomJoin(t, purchaseBillLines))
    .where(
      and(eq(purchaseBillLines.companyId, t.companyId), eq(purchaseBillLines.documentId, billId)),
    )
    .orderBy(asc(purchaseBillLines.lineNo));
}

/** The GRNs linked to each bill (by GRN number), for a page of bills in one query. */
export async function billGoodsReceipts(
  t: TenantTx,
  billIds: readonly string[],
): Promise<Map<string, GoodsReceiptLink[]>> {
  const links = new Map<string, GoodsReceiptLink[]>();
  if (billIds.length === 0) return links;
  const rows = await t.tx
    .select({
      billId: purchaseBillGoodsReceipts.purchaseBillId,
      id: goodsReceipts.id,
      // Only posted GRNs are linked, and a posted document keeps its number.
      number: sql<string>`coalesce(${goodsReceipts.number}, '')`,
    })
    .from(purchaseBillGoodsReceipts)
    .innerJoin(
      goodsReceipts,
      and(
        eq(goodsReceipts.id, purchaseBillGoodsReceipts.goodsReceiptId),
        eq(goodsReceipts.companyId, t.companyId),
      ),
    )
    .where(
      and(
        eq(purchaseBillGoodsReceipts.companyId, t.companyId),
        inArray(purchaseBillGoodsReceipts.purchaseBillId, [...billIds]),
      ),
    )
    .orderBy(asc(goodsReceipts.number), asc(goodsReceipts.id));
  for (const row of rows) {
    const list = links.get(row.billId) ?? [];
    list.push({ id: row.id, number: row.number });
    links.set(row.billId, list);
  }
  return links;
}

export async function insertBill(
  t: TenantTx,
  values: BillHeaderValues,
  userId: string,
): Promise<string> {
  const [row] = await t.tx
    .insert(purchaseBills)
    .values({ ...values, companyId: t.companyId, createdBy: userId, updatedBy: userId })
    .returning({ id: purchaseBills.id });
  if (!row) throw new Error('Purchase bill insert returned no row');
  return row.id;
}

export async function updateBill(
  t: TenantTx,
  id: string,
  values: BillHeaderValues,
  userId: string,
): Promise<void> {
  const updated = await t.tx
    .update(purchaseBills)
    .set({ ...values, updatedBy: userId })
    .where(and(inCompany(t), eq(purchaseBills.id, id)))
    .returning({ id: purchaseBills.id });
  if (updated.length === 0) throw new Error(`Purchase bill ${id} vanished inside its transaction`);
}

/** Replaces a draft's lines and GRN links (full input on every save). */
export async function replaceBillContent(
  t: TenantTx,
  billId: string,
  lines: readonly BillLineValues[],
  goodsReceiptIds: readonly string[],
): Promise<void> {
  await t.tx
    .delete(purchaseBillLines)
    .where(
      and(eq(purchaseBillLines.companyId, t.companyId), eq(purchaseBillLines.documentId, billId)),
    );
  await t.tx
    .delete(purchaseBillGoodsReceipts)
    .where(
      and(
        eq(purchaseBillGoodsReceipts.companyId, t.companyId),
        eq(purchaseBillGoodsReceipts.purchaseBillId, billId),
      ),
    );
  await t.tx.insert(purchaseBillLines).values(
    lines.map((line, index) => ({
      ...line,
      companyId: t.companyId,
      documentId: billId,
      lineNo: index + 1,
    })),
  );
  if (goodsReceiptIds.length > 0) {
    await t.tx.insert(purchaseBillGoodsReceipts).values(
      goodsReceiptIds.map((goodsReceiptId) => ({
        companyId: t.companyId,
        purchaseBillId: billId,
        goodsReceiptId,
      })),
    );
  }
}

/** Deletes a draft (its lines and GRN links go with it: `ON DELETE CASCADE`). */
export async function deleteBill(t: TenantTx, id: string): Promise<void> {
  const deleted = await t.tx
    .delete(purchaseBills)
    .where(and(inCompany(t), eq(purchaseBills.id, id)))
    .returning({ id: purchaseBills.id });
  if (deleted.length === 0) throw new Error(`Purchase bill ${id} vanished inside its transaction`);
}

export async function markBillPosted(
  t: TenantTx,
  id: string,
  number: string,
  userId: string,
): Promise<void> {
  const updated = await t.tx
    .update(purchaseBills)
    .set({ status: 'POSTED', number, postedAt: new Date(), postedBy: userId, updatedBy: userId })
    .where(and(inCompany(t), eq(purchaseBills.id, id), eq(purchaseBills.status, 'DRAFT')))
    .returning({ id: purchaseBills.id });
  if (updated.length === 0) throw new Error(`Purchase bill ${id} is no longer a draft`);
}

export async function markBillCancelled(t: TenantTx, id: string, userId: string): Promise<void> {
  const updated = await t.tx
    .update(purchaseBills)
    .set({ status: 'CANCELLED', cancelledAt: new Date(), cancelledBy: userId, updatedBy: userId })
    .where(and(inCompany(t), eq(purchaseBills.id, id), eq(purchaseBills.status, 'POSTED')))
    .returning({ id: purchaseBills.id });
  if (updated.length === 0) throw new Error(`Purchase bill ${id} is no longer posted`);
}
