/**
 * Read-only lookups a purchase bill needs from other tables (supplier, company, payment term, PO,
 * GRNs, items) plus the locks that make the post-time checks safe. Every query filters by
 * `t.companyId` (RLS is the second net), so another company's id simply is "not found".
 *
 * Lock order of a bill post (kept the same everywhere to avoid deadlocks): the bill row → the
 * supplier-bill-number advisory lock → the GRN headers (`FOR SHARE`, so a GRN cannot be cancelled
 * underneath) → the GRN lines (`FOR UPDATE`, sorted by id, so two bills of the same GRN line queue).
 */
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import {
  companies,
  goodsReceiptLines,
  goodsReceipts,
  items,
  paymentTerms,
  purchaseBillLines,
  purchaseBills,
  purchaseOrders,
  suppliers,
  uoms,
} from '../../../db/schema/index.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';

export interface SupplierRef {
  id: string;
  code: string;
  isActive: boolean;
  stateCode: string;
}

export interface PaymentTermRef {
  id: string;
  name: string;
  days: number;
  isActive: boolean;
}

export interface PurchaseOrderRef {
  id: string;
  supplierId: string;
  status: string;
  number: string | null;
}

export interface GoodsReceiptRef {
  id: string;
  supplierId: string;
  status: string;
  number: string | null;
}

export interface GoodsReceiptLineRef {
  id: string;
  goodsReceiptId: string;
  itemId: string;
  /** Received quantity (`numeric` text, 3 decimals). */
  qty: string;
}

export interface ItemRef {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  uomCode: string;
  uomDecimals: number;
}

export async function findSupplierRef(t: TenantTx, id: string): Promise<SupplierRef | null> {
  const [row] = await t.tx
    .select({
      id: suppliers.id,
      code: suppliers.code,
      isActive: suppliers.isActive,
      stateCode: suppliers.stateCode,
    })
    .from(suppliers)
    .where(and(eq(suppliers.companyId, t.companyId), eq(suppliers.id, id)));
  return row ?? null;
}

/** The company's GST state (null when not set in Company settings → every bill is INTER). */
export async function companyStateCode(t: TenantTx): Promise<string | null> {
  const [row] = await t.tx
    .select({ stateCode: companies.stateCode })
    .from(companies)
    .where(eq(companies.id, t.companyId));
  if (!row) throw new Error(`Company ${t.companyId} not found inside its own tenant`);
  return row.stateCode;
}

export async function findPaymentTermRef(t: TenantTx, id: string): Promise<PaymentTermRef | null> {
  const [row] = await t.tx
    .select({
      id: paymentTerms.id,
      name: paymentTerms.name,
      days: paymentTerms.days,
      isActive: paymentTerms.isActive,
    })
    .from(paymentTerms)
    .where(and(eq(paymentTerms.companyId, t.companyId), eq(paymentTerms.id, id)));
  return row ?? null;
}

export async function findPurchaseOrderRef(
  t: TenantTx,
  id: string,
): Promise<PurchaseOrderRef | null> {
  const [row] = await t.tx
    .select({
      id: purchaseOrders.id,
      supplierId: purchaseOrders.supplierId,
      status: purchaseOrders.status,
      number: purchaseOrders.number,
    })
    .from(purchaseOrders)
    .where(and(eq(purchaseOrders.companyId, t.companyId), eq(purchaseOrders.id, id)));
  return row ?? null;
}

/** GRN headers by id; `lock` takes `FOR SHARE` on them (post time). Sorted by id. */
export async function findGoodsReceiptRefs(
  t: TenantTx,
  ids: readonly string[],
  options: { lock?: boolean } = {},
): Promise<Map<string, GoodsReceiptRef>> {
  if (ids.length === 0) return new Map();
  const query = t.tx
    .select({
      id: goodsReceipts.id,
      supplierId: goodsReceipts.supplierId,
      status: goodsReceipts.status,
      number: goodsReceipts.number,
    })
    .from(goodsReceipts)
    .where(and(eq(goodsReceipts.companyId, t.companyId), inArray(goodsReceipts.id, [...ids])))
    .orderBy(asc(goodsReceipts.id));
  const rows = options.lock === true ? await query.for('share') : await query;
  return new Map(rows.map((row) => [row.id, row]));
}

/**
 * GRN lines by id, limited to the given GRNs (a line of another GRN is "not found"). `lock`
 * takes `FOR UPDATE` in id order (post time), so two bills billing the same line queue here and
 * the second one sees the first one's posted quantity.
 */
export async function findGoodsReceiptLineRefs(
  t: TenantTx,
  lineIds: readonly string[],
  goodsReceiptIds: readonly string[],
  options: { lock?: boolean } = {},
): Promise<Map<string, GoodsReceiptLineRef>> {
  if (lineIds.length === 0 || goodsReceiptIds.length === 0) return new Map();
  const query = t.tx
    .select({
      id: goodsReceiptLines.id,
      goodsReceiptId: goodsReceiptLines.documentId,
      itemId: goodsReceiptLines.itemId,
      qty: goodsReceiptLines.qty,
    })
    .from(goodsReceiptLines)
    .where(
      and(
        eq(goodsReceiptLines.companyId, t.companyId),
        inArray(goodsReceiptLines.id, [...lineIds]),
        inArray(goodsReceiptLines.documentId, [...goodsReceiptIds]),
      ),
    )
    .orderBy(asc(goodsReceiptLines.id));
  const rows = options.lock === true ? await query.for('update') : await query;
  return new Map(rows.map((row) => [row.id, row]));
}

/**
 * Quantity already billed per GRN line on POSTED bills other than `exceptBillId` (`numeric`
 * text). Drafts and cancelled bills do not count. Run it AFTER locking the GRN lines, so it reads
 * a snapshot taken once the lock is held (READ COMMITTED: each statement sees the latest commits).
 */
export async function billedQtyByGoodsReceiptLine(
  t: TenantTx,
  lineIds: readonly string[],
  exceptBillId: string | null,
): Promise<Map<string, string>> {
  if (lineIds.length === 0) return new Map();
  const rows = await t.tx
    .select({
      goodsReceiptLineId: purchaseBillLines.goodsReceiptLineId,
      qty: sql<string>`sum(${purchaseBillLines.qty})::text`,
    })
    .from(purchaseBillLines)
    .innerJoin(
      purchaseBills,
      and(
        eq(purchaseBills.id, purchaseBillLines.documentId),
        eq(purchaseBills.companyId, t.companyId),
      ),
    )
    .where(
      and(
        eq(purchaseBillLines.companyId, t.companyId),
        inArray(purchaseBillLines.goodsReceiptLineId, [...lineIds]),
        eq(purchaseBills.status, 'POSTED'),
        exceptBillId === null ? undefined : ne(purchaseBills.id, exceptBillId),
      ),
    )
    .groupBy(purchaseBillLines.goodsReceiptLineId);
  const billed = new Map<string, string>();
  for (const row of rows) {
    if (row.goodsReceiptLineId !== null) billed.set(row.goodsReceiptLineId, row.qty);
  }
  return billed;
}

export async function findItemRefs(
  t: TenantTx,
  ids: readonly string[],
): Promise<Map<string, ItemRef>> {
  if (ids.length === 0) return new Map();
  const rows = await t.tx
    .select({
      id: items.id,
      code: items.code,
      name: items.name,
      isActive: items.isActive,
      uomCode: uoms.code,
      uomDecimals: uoms.decimals,
    })
    .from(items)
    .innerJoin(uoms, and(eq(uoms.id, items.uomId), eq(uoms.companyId, t.companyId)))
    .where(and(eq(items.companyId, t.companyId), inArray(items.id, [...ids])));
  return new Map(rows.map((row) => [row.id, row]));
}

/**
 * Serialises saves that use the same supplier bill number of a supplier (there is no unique index:
 * the rule ignores cancelled bills). Held until the transaction ends; take it before
 * `supplierBillNoTaken` so two saves at the same time cannot both pass the check.
 */
export async function lockSupplierBillNo(
  t: TenantTx,
  supplierId: string,
  supplierBillNo: string,
): Promise<void> {
  const name = `purchaseBill:supplierBillNo:${t.companyId}:${supplierId}:${supplierBillNo.toLowerCase()}`;
  await t.tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${name}, 0))`);
}

/** The number of another non-cancelled bill of the supplier using this bill no (any case). */
export async function supplierBillNoTaken(
  t: TenantTx,
  supplierId: string,
  supplierBillNo: string,
  exceptBillId: string | null,
): Promise<{ id: string; number: string | null } | null> {
  const [row] = await t.tx
    .select({ id: purchaseBills.id, number: purchaseBills.number })
    .from(purchaseBills)
    .where(
      and(
        eq(purchaseBills.companyId, t.companyId),
        eq(purchaseBills.supplierId, supplierId),
        sql`lower(${purchaseBills.supplierBillNo}) = lower(${supplierBillNo})`,
        ne(purchaseBills.status, 'CANCELLED'),
        exceptBillId === null ? undefined : ne(purchaseBills.id, exceptBillId),
      ),
    )
    .limit(1);
  return row ?? null;
}
