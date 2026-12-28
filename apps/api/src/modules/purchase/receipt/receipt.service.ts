/**
 * Goods receipt (GRN) business rules (contract `purchase/purchase.ts`, life cycle
 * `core/documents.ts`, stock `stock-movement` skill):
 * - every call runs in ONE tenant transaction (`withTenant`) with its audit row;
 * - DRAFT: created, edited (full input) and deleted freely; no number, no stock;
 * - POST: number `PPP-MMYY-NNNN` (`goodsReceipt`) from the document date, stock IN into the GRN's
 *   warehouse through the core stock service, and the PO lines' received qty, all in the same
 *   transaction;
 * - posting not required (`settings/company/purchase-posting.repo.ts`, read inside the
 *   transaction): creating a receipt, or saving a draft (even unchanged), posts it in the same
 *   transaction, with ONE audit row; a refused post saves nothing. A posted receipt is never edited;
 * - CANCEL: refused while a non-cancelled purchase return or bill refers to the GRN; the stock is
 *   reversed (`insufficient_stock` when it was already used) and the PO's received qty lowered;
 * - supplier, warehouse and items must be ACTIVE records of the company when newly chosen;
 * - a line may be entered in the item's second unit; stock, received and returned quantities use
 *   its main-unit `qty` (`documents/line-units.ts`);
 * - against a PO: same supplier, PO SENT or PARTLY_RECEIVED, every line on a line of THAT PO with
 *   the same item, never more than the line's pending qty (checked on save, and again under lock
 *   when posting: `order-receiving.ts`). Without a PO, lines are free (no order line).
 *
 * Every save against a PO locks the PO row too, so the PO can't be edited underneath
 * (`order-editable.ts`). Lock order (no deadlocks): GRN row → PO row → PO lines → numbering series → stock.
 */
import {
  DOCUMENT_STATUSES,
  documentStatusSchema,
  type goodsReceiptInputSchema,
  PURCHASE_ORDER_STATUSES,
  purchaseOrderStatusSchema,
  type GoodsReceipt,
} from '@erp/shared';
import type { z } from 'zod';
import {
  changedFields,
  createdFields,
  writeAudit,
  type AuditEvent,
} from '../../../core/audit/audit.js';
import { AppError, type FieldIssue } from '../../../core/http/app-error.js';
import type { ListPage } from '../../../core/list/list-page.js';
import { nextDocumentNumber } from '../../../core/numbering/numbering.service.js';
import {
  milliToDisplay,
  milliToNumeric,
  numericToMilli,
  quantityToMilli,
} from '../../../core/stock/quantity.js';
import { assertStockBins, lineBinChecks, toBinRef } from '../../../core/stock/bin-rules.js';
import { postStock, reverseStock } from '../../../core/stock/stock.service.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { pgErrorOf, PG_CODES } from '../../../db/pg-errors.js';
import { purchaseOrderLines } from '../../../db/schema/index.js';
import { findWarehouseReference } from '../../masters/warehouse/warehouse.repo.js';
import { findPurchasePosting } from '../../settings/company/purchase-posting.repo.js';
import {
  receiveOnPurchaseOrder,
  RECEIVABLE_STATUSES,
  unreceiveOnPurchaseOrder,
  type PurchaseOrderStatusChange,
  type ReceiptLine,
} from '../order/order-receiving.js';
import {
  findPurchaseOrder,
  findPurchaseOrderLines,
  type PurchaseOrderLineRow,
} from '../order/order.repo.js';
import {
  documentLineIssues,
  referenceIssues,
  throwIssues,
  unitOf,
  withoutRefusedQuantities,
} from '../../documents/document-lines.js';
import { findSupplierParty, supplierCheck } from '../../documents/document-parties.js';
import {
  isoOrNull,
  requireDraftToChange,
  requireDraftToPost,
  requirePostedToCancel,
} from '../../documents/document-state.js';
import {
  lineQuantities,
  lineUnitAudit,
  lineUnitRef,
  type SavedUnitLine,
} from '../../documents/line-units.js';
import { loadSourceUnits } from '../../documents/line-units.repo.js';
import {
  allGoodsReceipts,
  deleteGoodsReceiptRow,
  findGoodsReceipt,
  findGoodsReceiptLines,
  findGoodsReceiptReferrer,
  insertGoodsReceipt,
  listGoodsReceipts,
  markGoodsReceiptCancelled,
  markGoodsReceiptPosted,
  replaceGoodsReceiptLines,
  updateGoodsReceiptHeader,
  type GoodsReceiptExportQuery,
  type GoodsReceiptHeaderRow,
  type GoodsReceiptHeaderValues,
  type GoodsReceiptLineRow,
  type GoodsReceiptLineValues,
  type GoodsReceiptListQuery,
} from './receipt.repo.js';

const ENTITY = 'goodsReceipt';
const LABEL = 'goods receipt';
const NOT_FOUND = 'This goods receipt was not found. It may have been deleted.';

export type GoodsReceiptValues = z.output<typeof goodsReceiptInputSchema>;
export type GoodsReceiptRow = Omit<GoodsReceipt, 'lines'>;
export interface GoodsReceiptReturnable {
  goodsReceipt: GoodsReceiptRow;
  lines: ({ goodsReceiptLineId: string; returnableQty: string } & Pick<
    GoodsReceipt['lines'][number],
    'item' | 'bin' | 'enteredUom' | 'uomFactor'
  >)[];
}

// ---------- mapping ----------

export function goodsReceiptStatusLabel(status: string): string {
  const parsed = documentStatusSchema.safeParse(status);
  return parsed.success ? DOCUMENT_STATUSES[parsed.data] : status;
}

export function toGoodsReceiptRow(row: GoodsReceiptHeaderRow): GoodsReceiptRow {
  return {
    id: row.id,
    number: row.number,
    documentDate: row.documentDate,
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    postedAt: isoOrNull(row.postedAt),
    cancelledAt: isoOrNull(row.cancelledAt),
    status: documentStatusSchema.parse(row.status),
    supplier: {
      id: row.supplierId,
      code: row.supplierCode,
      name: row.supplierName,
      stateCode: row.supplierStateCode,
    },
    // A GRN can only be saved against a posted PO, so the PO always has its number.
    purchaseOrder:
      row.purchaseOrderId === null
        ? null
        : { id: row.purchaseOrderId, number: row.purchaseOrderNumber ?? '' },
    warehouse: { id: row.warehouseId, code: row.warehouseCode, name: row.warehouseName },
    supplierDocNo: row.supplierDocNo,
  };
}

function itemRefOf(line: GoodsReceiptLineRow) {
  return {
    id: line.itemId,
    code: line.itemCode,
    name: line.itemName,
    uomCode: line.uomCode,
    uomDecimals: line.uomDecimals,
  };
}

export function toGoodsReceipt(
  row: GoodsReceiptHeaderRow,
  lines: readonly GoodsReceiptLineRow[],
): GoodsReceipt {
  return {
    ...toGoodsReceiptRow(row),
    lines: lines.map((line) => ({
      id: line.id,
      lineNo: line.lineNo,
      item: itemRefOf(line),
      bin: toBinRef(line),
      ...lineQuantities(line),
      returnedQty: line.returnedQty,
      purchaseOrderLineId: line.purchaseOrderLineId,
    })),
  };
}

// ---------- helpers ----------

async function existing(t: TenantTx, id: string): Promise<GoodsReceiptHeaderRow> {
  const row = await findGoodsReceipt(t, id, { forUpdate: true });
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return row;
}

async function postingRequired(t: TenantTx): Promise<boolean> {
  return (await findPurchasePosting(t)).goodsReceiptPostingRequired;
}

async function reload(t: TenantTx, id: string): Promise<GoodsReceipt> {
  const row = await findGoodsReceipt(t, id);
  if (!row) throw new Error(`Goods receipt ${id} vanished inside its own transaction`);
  return toGoodsReceipt(row, await findGoodsReceiptLines(t, id));
}

function lineAudit(line: GoodsReceiptLineValues): string {
  const order = line.purchaseOrderLineId === null ? '' : ` (PO line ${line.purchaseOrderLineId})`;
  const bin = line.binId === null ? '' : ` @${line.binId}`;
  return `${line.itemId} ${lineUnitAudit(line)}${bin}${order}`;
}

function auditSnapshot(header: GoodsReceiptHeaderValues, lines: readonly GoodsReceiptLineValues[]) {
  return { ...header, lines: lines.map(lineAudit) };
}

function savedSnapshot(row: GoodsReceiptHeaderRow, lines: readonly GoodsReceiptLineRow[]) {
  return auditSnapshot(headerValuesOf(row), lines);
}

function headerValuesOf(row: GoodsReceiptHeaderRow): GoodsReceiptHeaderValues {
  return {
    supplierId: row.supplierId,
    purchaseOrderId: row.purchaseOrderId,
    documentDate: row.documentDate,
    warehouseId: row.warehouseId,
    supplierDocNo: row.supplierDocNo,
    notes: row.notes,
  };
}

function poStatusLabel(status: string): string {
  const parsed = purchaseOrderStatusSchema.safeParse(status);
  return (parsed.success ? PURCHASE_ORDER_STATUSES[parsed.data] : status).toLowerCase();
}

/**
 * The purchase order rules of a save (field errors), with the PO locked `FOR UPDATE`: it can't be
 * edited meanwhile, and a post in the same transaction needs that lock anyway. See the module comment.
 */
async function purchaseOrderIssues(
  t: TenantTx,
  input: GoodsReceiptValues,
  lines: readonly GoodsReceiptLineValues[],
): Promise<FieldIssue[]> {
  const issues: FieldIssue[] = [];
  if (input.purchaseOrderId === null) {
    lines.forEach((line, index) => {
      if (line.purchaseOrderLineId !== null) {
        issues.push({
          path: `lines.${String(index)}.purchaseOrderLineId`,
          code: 'purchase_order_required',
          message: 'Choose the purchase order first, or clear the order line.',
        });
      }
    });
    return issues;
  }

  const po = await findPurchaseOrder(t, input.purchaseOrderId, { forUpdate: true });
  if (po?.number == null) {
    // A draft PO is not a document yet: it can't be received against (and is "not found" here).
    return [
      {
        path: 'purchaseOrderId',
        code: 'reference_not_found',
        message: 'Purchase order not found. Choose one from the list.',
      },
    ];
  }
  if (po.supplierId !== input.supplierId) {
    issues.push({
      path: 'purchaseOrderId',
      code: 'supplier_mismatch',
      message: `Purchase order ${po.number} is for ${po.supplierName}. Choose an order of this supplier.`,
    });
  }
  if (!RECEIVABLE_STATUSES.has(po.status)) {
    issues.push({
      path: 'purchaseOrderId',
      code: 'not_receivable',
      message: `Purchase order ${po.number} is ${poStatusLabel(po.status)}. Only sent or partly received orders can be received.`,
    });
  }
  if (issues.length > 0) return issues;

  const poLines = new Map((await findPurchaseOrderLines(t, po.id)).map((l) => [l.id, l]));
  const requested = new Map<string, bigint>();
  lines.forEach((line, index) => {
    const path = `lines.${String(index)}`;
    const poLine =
      line.purchaseOrderLineId === null ? undefined : poLines.get(line.purchaseOrderLineId);
    if (line.purchaseOrderLineId === null) {
      issues.push({
        path: `${path}.purchaseOrderLineId`,
        code: 'required',
        message: `Choose the line of purchase order ${po.number} this item is received against.`,
      });
    } else if (!poLine) {
      issues.push({
        path: `${path}.purchaseOrderLineId`,
        code: 'reference_not_found',
        message: `This line is not on purchase order ${po.number}. Choose one of its lines.`,
      });
    } else if (poLine.itemId !== line.itemId) {
      issues.push({
        path: `${path}.itemId`,
        code: 'item_mismatch',
        message: `The purchase order line is for ${poLine.itemCode}. Use the same item.`,
      });
    } else {
      requested.set(poLine.id, (requested.get(poLine.id) ?? 0n) + quantityToMilli(line.qty));
    }
  });
  issues.push(...pendingIssues(po.number, poLines, lines, requested));
  return issues;
}

function pendingIssues(
  poNumber: string,
  poLines: ReadonlyMap<string, PurchaseOrderLineRow>,
  lines: readonly GoodsReceiptLineValues[],
  requested: ReadonlyMap<string, bigint>,
): FieldIssue[] {
  const issues: FieldIssue[] = [];
  lines.forEach((line, index) => {
    const poLine =
      line.purchaseOrderLineId === null ? undefined : poLines.get(line.purchaseOrderLineId);
    if (poLine?.itemId !== line.itemId) return;
    const pending = numericToMilli(poLine.qty) - numericToMilli(poLine.receivedQty);
    if ((requested.get(poLine.id) ?? 0n) > pending) {
      issues.push({
        path: `lines.${String(index)}.qty`,
        code: 'over_receipt',
        message: `Only ${milliToDisplay(pending)} ${poLine.uomCode} is still pending on purchase order ${poNumber}.`,
      });
    }
  });
  return issues;
}

interface SavedDraft {
  supplierId: string;
  warehouseId: string;
  lines: readonly (SavedUnitLine & { binId: string | null })[];
}

/** The lines to store (a box on the order line stays the same box here) and their field issues. */
async function checkLines(t: TenantTx, input: GoodsReceiptValues, saved: SavedDraft | null) {
  const checked = await documentLineIssues(
    t,
    input.lines.map((line) => ({ ...line, sourceLineId: line.purchaseOrderLineId })),
    {
      saved: saved?.lines,
      sources: await loadSourceUnits(
        t,
        purchaseOrderLines,
        input.lines.map((line) => line.purchaseOrderLineId),
      ),
    },
  );
  const lines = input.lines.map((line, index): GoodsReceiptLineValues => ({
    itemId: line.itemId,
    binId: line.binId,
    ...unitOf(checked.units, index),
    purchaseOrderLineId: line.purchaseOrderLineId,
  }));
  return { lines, issues: checked.issues };
}

/** Validates a draft save; ONE `validation_failed` lists every bad field. */
async function prepare(t: TenantTx, input: GoodsReceiptValues, saved: SavedDraft | null) {
  const supplier = await findSupplierParty(t, input.supplierId);
  const issues = await referenceIssues([
    supplierCheck(supplier, input.supplierId, saved?.supplierId),
    {
      path: 'warehouseId',
      label: 'Warehouse',
      id: input.warehouseId,
      savedId: saved?.warehouseId,
      load: (id) => findWarehouseReference(t, id),
    },
  ]);
  const { lines, issues: lineIssues } = await checkLines(t, input, saved);
  issues.push(...lineIssues);
  // Order rules only make sense against a valid supplier.
  if (!issues.some((issue) => issue.path === 'supplierId')) {
    const orderIssues = await purchaseOrderIssues(t, input, lines);
    issues.push(...withoutRefusedQuantities(orderIssues, lineIssues));
  }
  throwIssues(issues);
  const savedBinIds = saved?.lines.map((line) => line.binId);
  await assertStockBins(t, lineBinChecks(input.warehouseId, lines, savedBinIds));
  const header: GoodsReceiptHeaderValues = {
    supplierId: input.supplierId,
    purchaseOrderId: input.purchaseOrderId,
    documentDate: input.documentDate,
    warehouseId: input.warehouseId,
    supplierDocNo: input.supplierDocNo,
    notes: input.notes,
  };
  return { header, lines };
}

/** A delete / line replace refused by a foreign key: another document points at this draft. */
async function removingDraft<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (pgErrorOf(error)?.code === PG_CODES.foreignKeyViolation) {
      throw new AppError(
        'not_allowed',
        'Another document refers to this goods receipt, so it cannot be changed or deleted.',
        undefined,
        { cause: error },
      );
    }
    throw error;
  }
}

function audit(t: TenantTx, ctx: ServiceContext, event: Omit<AuditEvent, 'entityType'>) {
  return writeAudit(t.tx, ctx.scope, { entityType: ENTITY, ...event });
}

function receiptLinesOf(lines: readonly GoodsReceiptLineRow[]): ReceiptLine[] {
  return lines.flatMap((line, index) =>
    line.purchaseOrderLineId === null
      ? []
      : [
          {
            path: `lines.${String(index)}`,
            purchaseOrderLineId: line.purchaseOrderLineId,
            itemId: line.itemId,
            itemCode: line.itemCode,
            itemName: line.itemName,
            uomCode: line.uomCode,
            qty: line.qty,
          },
        ],
  );
}

function orderAudit(change: PurchaseOrderStatusChange | null) {
  if (!change) return {};
  return {
    purchaseOrder: {
      id: change.id,
      number: change.number,
      status: { from: change.from, to: change.to },
    },
  };
}

/**
 * DRAFT → POSTED: the PO's received qty, the number of the document date's month and the stock IN.
 * Returns the audit changes, for the caller's own audit row (`from` is absent when the receipt is
 * created as POSTED).
 */
async function postReceipt(
  t: TenantTx,
  ctx: ServiceContext,
  row: GoodsReceiptHeaderValues & { id: string },
  from?: string,
) {
  const { id } = row;
  const lines = await findGoodsReceiptLines(t, id);
  if (row.purchaseOrderId === null && lines.some((l) => l.purchaseOrderLineId !== null)) {
    throw new Error(`Goods receipt ${id} has order lines but no purchase order`);
  }

  const orderChange =
    row.purchaseOrderId === null
      ? null
      : await receiveOnPurchaseOrder(t, {
          purchaseOrderId: row.purchaseOrderId,
          supplierId: row.supplierId,
          lines: receiptLinesOf(lines),
          userId: ctx.scope.userId,
        });
  const number = await nextDocumentNumber(t, 'goodsReceipt', row.documentDate);
  await postStock(t, {
    documentType: 'goodsReceipt',
    documentId: id,
    postingDate: row.documentDate,
    userId: ctx.scope.userId,
    lines: lines.map((line, index) => ({
      itemId: line.itemId,
      warehouseId: row.warehouseId,
      binId: line.binId,
      qty: line.qty,
      direction: 'IN',
      lineId: line.id,
      path: `lines.${String(index)}`,
    })),
  });
  await markGoodsReceiptPosted(t, id, number, ctx.scope.userId);
  return {
    number: { to: number },
    status: from === undefined ? { to: 'POSTED' } : { from, to: 'POSTED' },
    ...orderAudit(orderChange),
  };
}

// ---------- reads ----------

export async function listGoodsReceiptPage(
  ctx: ServiceContext,
  query: GoodsReceiptListQuery,
): Promise<ListPage<GoodsReceiptRow>> {
  const page = await withTenant(ctx.db, ctx.scope.companyId, (t) => listGoodsReceipts(t, query));
  return { ...page, items: page.items.map(toGoodsReceiptRow) };
}

export function getGoodsReceipt(ctx: ServiceContext, id: string): Promise<GoodsReceipt> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const row = await findGoodsReceipt(t, id);
    if (!row) throw new AppError('not_found', NOT_FOUND);
    return toGoodsReceipt(row, await findGoodsReceiptLines(t, id));
  });
}

/**
 * Lines that can still be returned (qty − returned), for a new purchase return. Only a POSTED
 * receipt can be returned against; any other status answers with no lines. Stock is not checked
 * here: posting the return refuses what is no longer in the warehouse.
 */
export function getGoodsReceiptReturnable(
  ctx: ServiceContext,
  id: string,
): Promise<GoodsReceiptReturnable> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const row = await findGoodsReceipt(t, id);
    if (!row) throw new AppError('not_found', NOT_FOUND);
    const lines = row.status === 'POSTED' ? await findGoodsReceiptLines(t, id) : [];
    return {
      goodsReceipt: toGoodsReceiptRow(row),
      lines: lines.flatMap((line) => {
        const returnable = numericToMilli(line.qty) - numericToMilli(line.returnedQty);
        return returnable > 0n
          ? [
              {
                goodsReceiptLineId: line.id,
                item: itemRefOf(line),
                bin: toBinRef(line),
                returnableQty: milliToNumeric(returnable),
                ...lineUnitRef(line),
              },
            ]
          : [];
      }),
    };
  });
}

// ---------- draft writes ----------

export function createGoodsReceipt(
  ctx: ServiceContext,
  input: GoodsReceiptValues,
): Promise<GoodsReceipt> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const prepared = await prepare(t, input, null);
    const id = await insertGoodsReceipt(t, prepared.header, ctx.scope.userId);
    await replaceGoodsReceiptLines(t, id, prepared.lines);
    const posted = (await postingRequired(t))
      ? {}
      : await postReceipt(t, ctx, { ...prepared.header, id });
    await audit(t, ctx, {
      action: 'purchase.receipt.create',
      entityId: id,
      changes: { ...createdFields(auditSnapshot(prepared.header, prepared.lines)), ...posted },
    });
    return reload(t, id);
  });
}

export function updateGoodsReceipt(
  ctx: ServiceContext,
  id: string,
  input: GoodsReceiptValues,
): Promise<GoodsReceipt> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    requireDraftToChange(before.status, LABEL, 'edit');
    const beforeLines = await findGoodsReceiptLines(t, id);
    const prepared = await prepare(t, input, {
      supplierId: before.supplierId,
      warehouseId: before.warehouseId,
      lines: beforeLines.map((line) => ({ ...line, sourceLineId: line.purchaseOrderLineId })),
    });
    const changes = changedFields(
      savedSnapshot(before, beforeLines),
      auditSnapshot(prepared.header, prepared.lines),
    );
    // Posting not required: saving the draft posts it, even when no field changed.
    const posts = !(await postingRequired(t));
    if (!changes && !posts) return toGoodsReceipt(before, beforeLines);
    if (changes) {
      await updateGoodsReceiptHeader(t, id, prepared.header, ctx.scope.userId);
      await removingDraft(() => replaceGoodsReceiptLines(t, id, prepared.lines));
    }
    const posted = posts
      ? await postReceipt(t, ctx, { ...prepared.header, id }, before.status)
      : {};
    await audit(t, ctx, {
      action: changes ? 'purchase.receipt.update' : 'purchase.receipt.post',
      entityId: id,
      changes: { ...changes, ...posted },
    });
    return reload(t, id);
  });
}

export function deleteGoodsReceipt(ctx: ServiceContext, id: string): Promise<void> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    requireDraftToChange(before.status, LABEL, 'delete');
    const lines = await findGoodsReceiptLines(t, id);
    await removingDraft(() => deleteGoodsReceiptRow(t, id));
    await audit(t, ctx, {
      action: 'purchase.receipt.delete',
      entityId: id,
      changes: { deleted: savedSnapshot(before, lines) },
    });
  });
}

// ---------- post / cancel ----------

export function postGoodsReceipt(ctx: ServiceContext, id: string): Promise<GoodsReceipt> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    requireDraftToPost(before.status, LABEL);
    const changes = await postReceipt(t, ctx, before, before.status);
    await audit(t, ctx, { action: 'purchase.receipt.post', entityId: id, changes });
    return reload(t, id);
  });
}

function referrerMessage(kind: 'purchaseReturn' | 'purchaseBill', number: string | null): string {
  const what = kind === 'purchaseReturn' ? 'purchase return' : 'purchase bill';
  return number === null
    ? `A draft ${what} refers to this goods receipt, so it can't be cancelled. Delete that draft first.`
    : `${what === 'purchase return' ? 'Purchase return' : 'Purchase bill'} ${number} refers to this goods receipt, so it can't be cancelled. Cancel it first.`;
}

export function cancelGoodsReceipt(ctx: ServiceContext, id: string): Promise<GoodsReceipt> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    requirePostedToCancel(before.status, LABEL);
    const referrer = await findGoodsReceiptReferrer(t, id);
    if (referrer) {
      throw new AppError('not_allowed', referrerMessage(referrer.kind, referrer.number), {
        referrer: referrer.kind,
        number: referrer.number,
      });
    }
    const lines = await findGoodsReceiptLines(t, id);
    const orderChange =
      before.purchaseOrderId === null
        ? null
        : await unreceiveOnPurchaseOrder(t, {
            purchaseOrderId: before.purchaseOrderId,
            lines: receiptLinesOf(lines),
            userId: ctx.scope.userId,
          });
    await reverseStock(t, {
      documentType: 'goodsReceipt',
      documentId: id,
      userId: ctx.scope.userId,
    });
    await markGoodsReceiptCancelled(t, id, ctx.scope.userId);
    await audit(t, ctx, {
      action: 'purchase.receipt.cancel',
      entityId: id,
      changes: { status: { from: before.status, to: 'CANCELLED' }, ...orderAudit(orderChange) },
    });
    return reload(t, id);
  });
}

// ---------- export ----------

export function exportGoodsReceipts(
  ctx: ServiceContext,
  query: GoodsReceiptExportQuery,
): Promise<GoodsReceiptHeaderRow[]> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const rows = await allGoodsReceipts(t, query);
    await audit(t, ctx, {
      action: 'purchase.receipt.export',
      changes: {
        filters: {
          q: query.q ?? null,
          status: query.status ?? null,
          supplierId: query.supplierId ?? null,
          purchaseOrderId: query.purchaseOrderId ?? null,
          dateFrom: query.dateFrom ?? null,
          dateTo: query.dateTo ?? null,
          sort: query.sort ?? null,
          dir: query.dir,
        },
        rows: rows.length,
      },
    });
    return rows;
  });
}
