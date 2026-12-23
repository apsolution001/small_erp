/**
 * Purchase order queries. Every function takes a `TenantTx` and ALSO filters by `t.companyId`
 * (RLS is the second net). Supplier, payment term, items and units are joined with the company
 * condition stated in the join (foreign keys skip RLS), never through correlated subqueries.
 * The supplier is an INNER join: a PO always has a supplier of its own company (checked on save).
 *
 * The receiving functions at the bottom are used by the goods receipt service, inside its post /
 * cancel transaction, after it locked the PO header (`findPurchaseOrder(…, { forUpdate })`).
 */
import { and, asc, count, eq, gte, lte, sql, type SQL } from 'drizzle-orm';
import {
  goodsReceipts,
  items,
  paymentTerms,
  purchaseBills,
  purchaseOrderLines,
  purchaseOrders,
  suppliers,
  uoms,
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
import type { PricedLine } from '../../documents/document-lines.js';
import { DRAFT } from '../../documents/document-state.js';
import { lineUnitValuesOf, type LineUnitRow } from '../../documents/line-units.js';
import { enteredUomJoin, enteredUoms, lineUnitColumns } from '../../documents/line-units.repo.js';

// ---------- rows ----------

/** A PO header as stored (+ supplier and payment term). Decimals are `numeric` text. */
export interface PurchaseOrderHeaderRow {
  id: string;
  number: string | null;
  documentDate: string;
  /** Guarded by `purchase_orders_status_ck`. */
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
  expectedDate: string | null;
  paymentTermId: string | null;
  paymentTermName: string | null;
  /** Guarded by `purchase_orders_tax_mode_ck`. */
  taxMode: string;
  taxableTotal: string;
  cgstTotal: string;
  sgstTotal: string;
  igstTotal: string;
  grandTotal: string;
}

export interface PurchaseOrderLineRow extends LineUnitRow {
  id: string;
  lineNo: number;
  itemId: string;
  itemCode: string;
  itemName: string;
  uomCode: string;
  uomDecimals: number;
  receivedQty: string;
  rate: string;
  discountPct: string;
  gstRate: string;
  taxableAmount: string;
  cgstAmount: string;
  sgstAmount: string;
  igstAmount: string;
  lineTotal: string;
}

/** What a draft save writes on the header (amounts computed by the service). */
export interface PurchaseOrderHeaderValues {
  supplierId: string;
  documentDate: string;
  expectedDate: string | null;
  paymentTermId: string | null;
  notes: string | null;
  taxMode: string;
  taxableTotal: string;
  cgstTotal: string;
  sgstTotal: string;
  igstTotal: string;
  grandTotal: string;
}

export type PurchaseOrderSort = 'number' | 'documentDate' | 'grandTotal';

export interface PurchaseOrderListQuery {
  page: number;
  pageSize: number;
  q?: string | undefined;
  sort?: PurchaseOrderSort | undefined;
  dir: 'asc' | 'desc';
  status?: string | undefined;
  supplierId?: string | undefined;
  dateFrom?: string | undefined;
  dateTo?: string | undefined;
}
export type PurchaseOrderExportQuery = Omit<PurchaseOrderListQuery, 'page' | 'pageSize'>;

// ---------- reads ----------

const headerColumns = {
  id: purchaseOrders.id,
  number: purchaseOrders.number,
  documentDate: purchaseOrders.documentDate,
  status: purchaseOrders.status,
  notes: purchaseOrders.notes,
  createdAt: purchaseOrders.createdAt,
  updatedAt: purchaseOrders.updatedAt,
  postedAt: purchaseOrders.postedAt,
  cancelledAt: purchaseOrders.cancelledAt,
  supplierId: purchaseOrders.supplierId,
  supplierCode: suppliers.code,
  supplierName: suppliers.name,
  supplierStateCode: suppliers.stateCode,
  expectedDate: purchaseOrders.expectedDate,
  paymentTermId: purchaseOrders.paymentTermId,
  paymentTermName: paymentTerms.name,
  taxMode: purchaseOrders.taxMode,
  taxableTotal: purchaseOrders.taxableTotal,
  cgstTotal: purchaseOrders.cgstTotal,
  sgstTotal: purchaseOrders.sgstTotal,
  igstTotal: purchaseOrders.igstTotal,
  grandTotal: purchaseOrders.grandTotal,
};

const inCompany = (t: TenantTx) => eq(purchaseOrders.companyId, t.companyId);
const sameCompanySupplier = (t: TenantTx) =>
  and(eq(suppliers.id, purchaseOrders.supplierId), eq(suppliers.companyId, t.companyId));
const sameCompanyPaymentTerm = (t: TenantTx) =>
  and(eq(paymentTerms.id, purchaseOrders.paymentTermId), eq(paymentTerms.companyId, t.companyId));

function selectHeaders(t: TenantTx) {
  return t.tx
    .select(headerColumns)
    .from(purchaseOrders)
    .innerJoin(suppliers, sameCompanySupplier(t))
    .leftJoin(paymentTerms, sameCompanyPaymentTerm(t));
}

const spec = listSpec<PurchaseOrderSort>({
  search: [purchaseOrders.number, suppliers.name],
  sort: {
    number: purchaseOrders.number,
    documentDate: purchaseOrders.documentDate,
    grandTotal: purchaseOrders.grandTotal,
  },
  defaultSort: 'documentDate',
  id: purchaseOrders.id,
  isActive: null,
});

function listFilter(t: TenantTx, query: PurchaseOrderExportQuery): SQL | undefined {
  return and(
    inCompany(t),
    searchCondition(spec.search, query.q),
    query.status === undefined ? undefined : eq(purchaseOrders.status, query.status),
    query.supplierId === undefined ? undefined : eq(purchaseOrders.supplierId, query.supplierId),
    query.dateFrom === undefined ? undefined : gte(purchaseOrders.documentDate, query.dateFrom),
    query.dateTo === undefined ? undefined : lte(purchaseOrders.documentDate, query.dateTo),
  );
}

function pageOf(t: TenantTx, where: SQL | undefined, query: PurchaseOrderExportQuery) {
  return (limit: number, offset: number): Promise<PurchaseOrderHeaderRow[]> =>
    selectHeaders(t)
      .where(where)
      .orderBy(...listOrderBy(spec, query))
      .limit(limit)
      .offset(offset);
}

export function listPurchaseOrders(
  t: TenantTx,
  query: PurchaseOrderListQuery,
): Promise<ListPage<PurchaseOrderHeaderRow>> {
  const where = listFilter(t, query);
  return listPage(query, {
    rows: pageOf(t, where, query),
    // The search also matches the supplier's name, so the count runs over the same join.
    count: async () => {
      const [row] = await t.tx
        .select({ total: count() })
        .from(purchaseOrders)
        .innerJoin(suppliers, sameCompanySupplier(t))
        .where(where);
      return row?.total ?? 0;
    },
  });
}

/** Every row matching the list filters, in list order (export). */
export function allPurchaseOrders(
  t: TenantTx,
  query: PurchaseOrderExportQuery,
): Promise<PurchaseOrderHeaderRow[]> {
  return allRows(pageOf(t, listFilter(t, query), query));
}

/**
 * One PO header of the company, or null. `forUpdate` locks the PO row only
 * (`FOR UPDATE OF purchase_orders`), never the joined supplier or payment term.
 */
export async function findPurchaseOrder(
  t: TenantTx,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<PurchaseOrderHeaderRow | null> {
  const query = selectHeaders(t).where(and(inCompany(t), eq(purchaseOrders.id, id)));
  const [row] =
    options.forUpdate === true ? await query.for('update', { of: purchaseOrders }) : await query;
  return row ?? null;
}

/** The PO's lines with their items and units, in line order. */
export function findPurchaseOrderLines(
  t: TenantTx,
  documentId: string,
): Promise<PurchaseOrderLineRow[]> {
  return t.tx
    .select({
      id: purchaseOrderLines.id,
      lineNo: purchaseOrderLines.lineNo,
      itemId: purchaseOrderLines.itemId,
      itemCode: items.code,
      itemName: items.name,
      uomCode: uoms.code,
      uomDecimals: uoms.decimals,
      ...lineUnitColumns(purchaseOrderLines),
      receivedQty: purchaseOrderLines.receivedQty,
      rate: purchaseOrderLines.rate,
      discountPct: purchaseOrderLines.discountPct,
      gstRate: purchaseOrderLines.gstRate,
      taxableAmount: purchaseOrderLines.taxableAmount,
      cgstAmount: purchaseOrderLines.cgstAmount,
      sgstAmount: purchaseOrderLines.sgstAmount,
      igstAmount: purchaseOrderLines.igstAmount,
      lineTotal: purchaseOrderLines.lineTotal,
    })
    .from(purchaseOrderLines)
    .innerJoin(
      items,
      and(eq(items.id, purchaseOrderLines.itemId), eq(items.companyId, t.companyId)),
    )
    .innerJoin(uoms, and(eq(uoms.id, items.uomId), eq(uoms.companyId, t.companyId)))
    .innerJoin(enteredUoms, enteredUomJoin(t, purchaseOrderLines))
    .where(
      and(
        eq(purchaseOrderLines.companyId, t.companyId),
        eq(purchaseOrderLines.documentId, documentId),
      ),
    )
    .orderBy(asc(purchaseOrderLines.lineNo));
}

// ---------- documents that refer to the order ----------

/** A goods receipt or purchase bill that refers to a purchase order. */
export interface PurchaseOrderReferrer {
  kind: 'goodsReceipt' | 'purchaseBill';
  /** Null while DRAFT. */
  number: string | null;
  status: string;
}

/**
 * A document of ANY status that refers to the order: a posted or cancelled one when there is one
 * (it stays for good), else a draft (it can be deleted); null when none does. A receipt with order
 * lines always names the order on its header (receipt.service.ts), so the header is enough.
 */
export async function findPurchaseOrderReferrer(
  t: TenantTx,
  orderId: string,
): Promise<PurchaseOrderReferrer | null> {
  const [receipt] = await t.tx
    .select({ number: goodsReceipts.number, status: goodsReceipts.status })
    .from(goodsReceipts)
    .where(
      and(eq(goodsReceipts.companyId, t.companyId), eq(goodsReceipts.purchaseOrderId, orderId)),
    )
    .orderBy(sql`(${goodsReceipts.status} = ${DRAFT})`)
    .limit(1);
  const [bill] = await t.tx
    .select({ number: purchaseBills.number, status: purchaseBills.status })
    .from(purchaseBills)
    .where(
      and(eq(purchaseBills.companyId, t.companyId), eq(purchaseBills.purchaseOrderId, orderId)),
    )
    .orderBy(sql`(${purchaseBills.status} = ${DRAFT})`)
    .limit(1);
  const found: PurchaseOrderReferrer[] = [];
  if (receipt) found.push({ kind: 'goodsReceipt', ...receipt });
  if (bill) found.push({ kind: 'purchaseBill', ...bill });
  return found.find((referrer) => referrer.status !== DRAFT) ?? found[0] ?? null;
}

// ---------- draft writes ----------

export async function insertPurchaseOrder(
  t: TenantTx,
  values: PurchaseOrderHeaderValues,
  userId: string,
): Promise<string> {
  const [row] = await t.tx
    .insert(purchaseOrders)
    .values({ ...values, companyId: t.companyId, createdBy: userId, updatedBy: userId })
    .returning({ id: purchaseOrders.id });
  if (!row) throw new Error('Purchase order insert returned no row');
  return row.id;
}

export async function updatePurchaseOrderHeader(
  t: TenantTx,
  id: string,
  values: PurchaseOrderHeaderValues,
  userId: string,
): Promise<void> {
  const [row] = await t.tx
    .update(purchaseOrders)
    .set({ ...values, updatedBy: userId })
    .where(and(inCompany(t), eq(purchaseOrders.id, id)))
    .returning({ id: purchaseOrders.id });
  if (!row) throw new Error(`Purchase order ${id} vanished inside its own transaction`);
}

/** Replaces every line of an order being edited (line numbers 1…n in the given order). */
export async function replacePurchaseOrderLines(
  t: TenantTx,
  documentId: string,
  lines: readonly PricedLine[],
): Promise<void> {
  await t.tx
    .delete(purchaseOrderLines)
    .where(
      and(
        eq(purchaseOrderLines.companyId, t.companyId),
        eq(purchaseOrderLines.documentId, documentId),
      ),
    );
  if (lines.length === 0) return;
  await t.tx.insert(purchaseOrderLines).values(
    lines.map((line, index) => ({
      companyId: t.companyId,
      documentId,
      lineNo: index + 1,
      itemId: line.itemId,
      ...lineUnitValuesOf(line),
      rate: line.rate,
      discountPct: line.discountPct,
      gstRate: String(line.gstRate),
      taxableAmount: line.taxableAmount,
      cgstAmount: line.cgstAmount,
      sgstAmount: line.sgstAmount,
      igstAmount: line.igstAmount,
      lineTotal: line.lineTotal,
    })),
  );
}

/** Deletes a draft (its lines go with it: `on delete cascade`). */
export async function deletePurchaseOrderRow(t: TenantTx, id: string): Promise<void> {
  await t.tx.delete(purchaseOrders).where(and(inCompany(t), eq(purchaseOrders.id, id)));
}

// ---------- status changes ----------

export async function markPurchaseOrderPosted(
  t: TenantTx,
  id: string,
  number: string,
  userId: string,
): Promise<void> {
  await t.tx
    .update(purchaseOrders)
    .set({
      number,
      status: 'SENT',
      postedAt: sql`now()`,
      postedBy: userId,
      updatedBy: userId,
    })
    .where(and(inCompany(t), eq(purchaseOrders.id, id)));
}

export async function markPurchaseOrderCancelled(
  t: TenantTx,
  id: string,
  userId: string,
): Promise<void> {
  await t.tx
    .update(purchaseOrders)
    .set({ status: 'CANCELLED', cancelledAt: sql`now()`, cancelledBy: userId, updatedBy: userId })
    .where(and(inCompany(t), eq(purchaseOrders.id, id)));
}

export async function setPurchaseOrderStatus(
  t: TenantTx,
  id: string,
  status: string,
  userId: string,
): Promise<void> {
  await t.tx
    .update(purchaseOrders)
    .set({ status, updatedBy: userId })
    .where(and(inCompany(t), eq(purchaseOrders.id, id)));
}

// ---------- receiving (goods receipt post / cancel) ----------

export interface ReceivingLine {
  id: string;
  itemId: string;
  qty: string;
  receivedQty: string;
}

/**
 * Locks every line of the PO `FOR UPDATE` (in id order) and returns its quantities. The caller
 * locked the PO header first, so the lock order is always header → lines.
 */
export function lockPurchaseOrderLines(t: TenantTx, documentId: string): Promise<ReceivingLine[]> {
  return t.tx
    .select({
      id: purchaseOrderLines.id,
      itemId: purchaseOrderLines.itemId,
      qty: purchaseOrderLines.qty,
      receivedQty: purchaseOrderLines.receivedQty,
    })
    .from(purchaseOrderLines)
    .where(
      and(
        eq(purchaseOrderLines.companyId, t.companyId),
        eq(purchaseOrderLines.documentId, documentId),
      ),
    )
    .orderBy(asc(purchaseOrderLines.id))
    .for('update');
}

/**
 * Sets each (already locked) line's received quantity. `purchase_order_lines_received_ck`
 * (0 ≤ received ≤ qty) is the database's safety net behind the service's own check.
 */
export async function setReceivedQty(
  t: TenantTx,
  updates: readonly { lineId: string; receivedQty: string }[],
): Promise<void> {
  if (updates.length === 0) return;
  const values = sql.join(
    updates.map((u) => sql`(${u.lineId}::uuid, ${u.receivedQty}::numeric)`),
    sql`, `,
  );
  await t.tx.execute(sql`
    update ${purchaseOrderLines} as l
       set received_qty = v.received_qty
      from (values ${values}) as v(id, received_qty)
     where l.company_id = ${t.companyId}
       and l.id = v.id`);
}
