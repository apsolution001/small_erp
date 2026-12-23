/**
 * Purchase order business rules (contract `purchase/purchase.ts`, life cycle `core/documents.ts`):
 * - every call runs in ONE tenant transaction (`withTenant`) with its audit row;
 * - DRAFT: created, edited (full input) and deleted freely; no number;
 * - POST: DRAFT → SENT, number `PPP-MMYY-NNNN` (`purchaseOrder`) from the document date;
 * - CANCEL: SENT → CANCELLED, refused once anything was received (cancel the GRNs first);
 * - receipts move SENT ↔ PARTLY_RECEIVED ↔ RECEIVED (`order-receiving.ts`, called by the GRN);
 * - supplier, payment term and items must be ACTIVE records of the company when newly chosen;
 *   the ones already on the draft stay allowed (active-reference rule); a newly chosen item must
 *   also be a purchase item (`items.is_purchase`);
 * - line amounts and totals are computed HERE (`core/gst.ts`, split by the company's and the
 *   supplier's state); the client's amounts are never trusted;
 * - a line may be entered in the item's second unit: its rate is per that unit, received and
 *   pending quantities stay in the main unit (`documents/line-units.ts`);
 * - another company's id is simply "not found" (404).
 */
import {
  PURCHASE_ORDER_STATUSES,
  type purchaseOrderInputSchema,
  purchaseOrderStatusSchema,
  taxModeFor,
  taxModeSchema,
  type PurchaseOrder,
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
import { milliToNumeric, numericToMilli } from '../../../core/stock/quantity.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { pgErrorOf, PG_CODES } from '../../../db/pg-errors.js';
import { findPaymentTermReference } from '../../masters/payment-term/payment-term.repo.js';
import {
  documentLineIssues,
  type DocumentItem,
  normalisePricedLine,
  pricedLineAudit,
  priceLines,
  referenceIssues,
  throwIssues,
  unitOf,
  type PricedLineValues,
} from '../../documents/document-lines.js';
import {
  lineQuantities,
  lineUnitRef,
  lineUnitValuesOf,
  type SavedUnitLine,
} from '../../documents/line-units.js';
import {
  companyStateCode,
  findSupplierParty,
  supplierCheck,
} from '../../documents/document-parties.js';
import {
  isoOrNull,
  requireDraftToChange,
  requireDraftToPost,
  requirePostedToCancel,
} from '../../documents/document-state.js';
import { RECEIVABLE_STATUSES } from './order-receiving.js';
import {
  allPurchaseOrders,
  deletePurchaseOrderRow,
  findPurchaseOrder,
  findPurchaseOrderLines,
  insertPurchaseOrder,
  listPurchaseOrders,
  markPurchaseOrderCancelled,
  markPurchaseOrderPosted,
  replacePurchaseOrderLines,
  updatePurchaseOrderHeader,
  type PurchaseOrderExportQuery,
  type PurchaseOrderHeaderRow,
  type PurchaseOrderHeaderValues,
  type PurchaseOrderLineRow,
  type PurchaseOrderListQuery,
} from './order.repo.js';

const ENTITY = 'purchaseOrder';
const LABEL = 'purchase order';
const NOT_FOUND = 'This purchase order was not found. It may have been deleted.';

export type PurchaseOrderValues = z.output<typeof purchaseOrderInputSchema>;
export type PurchaseOrderRow = Omit<PurchaseOrder, 'lines'>;
export interface PurchaseOrderPending {
  purchaseOrder: PurchaseOrderRow;
  lines: ({ purchaseOrderLineId: string } & Pick<
    PurchaseOrder['lines'][number],
    'item' | 'pendingQty' | 'enteredUom' | 'uomFactor' | 'rate' | 'discountPct' | 'gstRate'
  >)[];
}

// ---------- mapping ----------

export function purchaseOrderStatusLabel(status: string): string {
  const parsed = purchaseOrderStatusSchema.safeParse(status);
  return parsed.success ? PURCHASE_ORDER_STATUSES[parsed.data] : status;
}

export function toPurchaseOrderRow(row: PurchaseOrderHeaderRow): PurchaseOrderRow {
  return {
    id: row.id,
    number: row.number,
    documentDate: row.documentDate,
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    postedAt: isoOrNull(row.postedAt),
    cancelledAt: isoOrNull(row.cancelledAt),
    status: purchaseOrderStatusSchema.parse(row.status),
    supplier: {
      id: row.supplierId,
      code: row.supplierCode,
      name: row.supplierName,
      stateCode: row.supplierStateCode,
    },
    expectedDate: row.expectedDate,
    paymentTerm:
      row.paymentTermId === null || row.paymentTermName === null
        ? null
        : { id: row.paymentTermId, name: row.paymentTermName },
    taxMode: taxModeSchema.parse(row.taxMode),
    taxableTotal: row.taxableTotal,
    cgstTotal: row.cgstTotal,
    sgstTotal: row.sgstTotal,
    igstTotal: row.igstTotal,
    grandTotal: row.grandTotal,
  };
}

function pendingOf(line: PurchaseOrderLineRow): string {
  return milliToNumeric(numericToMilli(line.qty) - numericToMilli(line.receivedQty));
}

function itemRefOf(line: PurchaseOrderLineRow) {
  return {
    id: line.itemId,
    code: line.itemCode,
    name: line.itemName,
    uomCode: line.uomCode,
    uomDecimals: line.uomDecimals,
  };
}

export function toPurchaseOrder(
  row: PurchaseOrderHeaderRow,
  lines: readonly PurchaseOrderLineRow[],
): PurchaseOrder {
  return {
    ...toPurchaseOrderRow(row),
    lines: lines.map((line) => ({
      id: line.id,
      lineNo: line.lineNo,
      item: itemRefOf(line),
      ...lineQuantities(line),
      receivedQty: line.receivedQty,
      pendingQty: pendingOf(line),
      rate: line.rate,
      discountPct: line.discountPct,
      gstRate: Number(line.gstRate),
      taxableAmount: line.taxableAmount,
      cgstAmount: line.cgstAmount,
      sgstAmount: line.sgstAmount,
      igstAmount: line.igstAmount,
      lineTotal: line.lineTotal,
    })),
  };
}

// ---------- helpers ----------

async function existing(t: TenantTx, id: string): Promise<PurchaseOrderHeaderRow> {
  const row = await findPurchaseOrder(t, id, { forUpdate: true });
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return row;
}

async function reload(t: TenantTx, id: string): Promise<PurchaseOrder> {
  const row = await findPurchaseOrder(t, id);
  if (!row) throw new Error(`Purchase order ${id} vanished inside its own transaction`);
  return toPurchaseOrder(row, await findPurchaseOrderLines(t, id));
}

/** The fields an audit row compares (lines in a short text form). */
function auditSnapshot(header: PurchaseOrderHeaderValues, lines: readonly PricedLineValues[]) {
  return {
    supplierId: header.supplierId,
    documentDate: header.documentDate,
    expectedDate: header.expectedDate,
    paymentTermId: header.paymentTermId,
    notes: header.notes,
    lines: lines.map(pricedLineAudit),
    grandTotal: header.grandTotal,
  };
}

function savedSnapshot(row: PurchaseOrderHeaderRow, lines: readonly PurchaseOrderLineRow[]) {
  return auditSnapshot(row, savedLineValues(lines));
}

function savedLineValues(lines: readonly PurchaseOrderLineRow[]): PricedLineValues[] {
  return lines.map((line) => ({
    itemId: line.itemId,
    ...lineUnitValuesOf(line),
    rate: line.rate,
    discountPct: line.discountPct,
    gstRate: Number(line.gstRate),
  }));
}

interface SavedDraft {
  supplierId: string;
  paymentTermId: string | null;
  lines: readonly SavedUnitLine[];
}

/**
 * A newly chosen item must be a purchase item (`items.is_purchase`). An item already on the saved
 * order stays allowed.
 */
function purchaseItemIssues(
  lines: PurchaseOrderValues['lines'],
  found: ReadonlyMap<string, DocumentItem>,
  saved: SavedDraft | null,
): FieldIssue[] {
  const savedItemIds = new Set(saved?.lines.map((line) => line.itemId));
  return lines.flatMap((line, index) => {
    const item = found.get(line.itemId);
    if (!item || item.isPurchase || savedItemIds.has(item.id)) return [];
    return [
      {
        path: `lines.${String(index)}.itemId`,
        code: 'not_purchase_item',
        message: `${item.code} is not a purchase item. Choose another item, or turn on "Purchase item" in the item master.`,
      },
    ];
  });
}

/**
 * Validates a draft save against the database and computes every amount. One
 * `validation_failed` lists all bad fields (supplier, payment term, items, units, qty decimals).
 */
async function prepare(t: TenantTx, input: PurchaseOrderValues, saved: SavedDraft | null) {
  const supplier = await findSupplierParty(t, input.supplierId);
  const issues = await referenceIssues([
    supplierCheck(supplier, input.supplierId, saved?.supplierId),
    {
      path: 'paymentTermId',
      label: 'Payment term',
      id: input.paymentTermId,
      savedId: saved?.paymentTermId,
      load: (id) => findPaymentTermReference(t, id),
    },
  ]);
  const checked = await documentLineIssues(t, input.lines, { saved: saved?.lines });
  const purchaseIssues = purchaseItemIssues(input.lines, checked.items, saved);
  throwIssues([...issues, ...checked.issues, ...purchaseIssues]);
  if (!supplier) throw new Error('Supplier passed its reference check but was not loaded');

  const taxMode = taxModeFor(await companyStateCode(t), supplier.stateCode);
  const lines = input.lines.map((line, i) => normalisePricedLine(line, unitOf(checked.units, i)));
  const priced = priceLines(lines, taxMode);
  const header: PurchaseOrderHeaderValues = {
    supplierId: input.supplierId,
    documentDate: input.documentDate,
    expectedDate: input.expectedDate,
    paymentTermId: input.paymentTermId,
    notes: input.notes,
    taxMode,
    ...priced.totals,
  };
  return { header, lines: priced.lines };
}

/** A delete / line replace refused by a foreign key: another document points at this draft. */
async function removingDraft<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (pgErrorOf(error)?.code === PG_CODES.foreignKeyViolation) {
      throw new AppError(
        'not_allowed',
        'Another document refers to this purchase order, so it cannot be changed or deleted.',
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

// ---------- reads ----------

export async function listPurchaseOrderPage(
  ctx: ServiceContext,
  query: PurchaseOrderListQuery,
): Promise<ListPage<PurchaseOrderRow>> {
  const page = await withTenant(ctx.db, ctx.scope.companyId, (t) => listPurchaseOrders(t, query));
  return { ...page, items: page.items.map(toPurchaseOrderRow) };
}

export async function getPurchaseOrder(ctx: ServiceContext, id: string): Promise<PurchaseOrder> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const row = await findPurchaseOrder(t, id);
    if (!row) throw new AppError('not_found', NOT_FOUND);
    return toPurchaseOrder(row, await findPurchaseOrderLines(t, id));
  });
}

/**
 * Lines still to receive (main unit), for a new goods receipt, with the unit and price of the order
 * line to prefill it. Only a SENT or PARTLY_RECEIVED order can be
 * received; any other status answers with no lines.
 */
export function getPurchaseOrderPending(
  ctx: ServiceContext,
  id: string,
): Promise<PurchaseOrderPending> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const row = await findPurchaseOrder(t, id);
    if (!row) throw new AppError('not_found', NOT_FOUND);
    const lines = RECEIVABLE_STATUSES.has(row.status) ? await findPurchaseOrderLines(t, id) : [];
    return {
      purchaseOrder: toPurchaseOrderRow(row),
      lines: lines
        .filter((line) => numericToMilli(line.qty) > numericToMilli(line.receivedQty))
        .map((line) => ({
          purchaseOrderLineId: line.id,
          item: itemRefOf(line),
          pendingQty: pendingOf(line),
          ...lineUnitRef(line),
          rate: line.rate,
          discountPct: line.discountPct,
          gstRate: Number(line.gstRate),
        })),
    };
  });
}

// ---------- draft writes ----------

export function createPurchaseOrder(
  ctx: ServiceContext,
  input: PurchaseOrderValues,
): Promise<PurchaseOrder> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const prepared = await prepare(t, input, null);
    const id = await insertPurchaseOrder(t, prepared.header, ctx.scope.userId);
    await replacePurchaseOrderLines(t, id, prepared.lines);
    await audit(t, ctx, {
      action: 'purchase.order.create',
      entityId: id,
      changes: createdFields(auditSnapshot(prepared.header, prepared.lines)),
    });
    return reload(t, id);
  });
}

export function updatePurchaseOrder(
  ctx: ServiceContext,
  id: string,
  input: PurchaseOrderValues,
): Promise<PurchaseOrder> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    requireDraftToChange(before.status, LABEL, 'edit');
    const beforeLines = await findPurchaseOrderLines(t, id);
    const prepared = await prepare(t, input, {
      supplierId: before.supplierId,
      paymentTermId: before.paymentTermId,
      lines: beforeLines,
    });
    const changes = changedFields(
      savedSnapshot(before, beforeLines),
      auditSnapshot(prepared.header, prepared.lines),
    );
    if (!changes) return toPurchaseOrder(before, beforeLines);
    await updatePurchaseOrderHeader(t, id, prepared.header, ctx.scope.userId);
    await removingDraft(() => replacePurchaseOrderLines(t, id, prepared.lines));
    await audit(t, ctx, { action: 'purchase.order.update', entityId: id, changes });
    return reload(t, id);
  });
}

export function deletePurchaseOrder(ctx: ServiceContext, id: string): Promise<void> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    requireDraftToChange(before.status, LABEL, 'delete');
    const lines = await findPurchaseOrderLines(t, id);
    await removingDraft(() => deletePurchaseOrderRow(t, id));
    await audit(t, ctx, {
      action: 'purchase.order.delete',
      entityId: id,
      changes: { deleted: savedSnapshot(before, lines) },
    });
  });
}

// ---------- post / cancel ----------

export function postPurchaseOrder(ctx: ServiceContext, id: string): Promise<PurchaseOrder> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    requireDraftToPost(before.status, LABEL);
    const number = await nextDocumentNumber(t, 'purchaseOrder', before.documentDate);
    await markPurchaseOrderPosted(t, id, number, ctx.scope.userId);
    await audit(t, ctx, {
      action: 'purchase.order.post',
      entityId: id,
      changes: { number: { to: number }, status: { from: before.status, to: 'SENT' } },
    });
    return reload(t, id);
  });
}

export function cancelPurchaseOrder(ctx: ServiceContext, id: string): Promise<PurchaseOrder> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    requirePostedToCancel(before.status, LABEL);
    // The header lock above queues this behind any GRN posting against the order, so the
    // received quantities read here are final.
    const lines = await findPurchaseOrderLines(t, id);
    const received = lines.some((line) => numericToMilli(line.receivedQty) > 0n);
    if (received || before.status !== 'SENT') {
      throw new AppError(
        'not_allowed',
        `Goods were already received against ${before.number ?? 'this purchase order'}, so it can't be cancelled. Cancel those goods receipts first.`,
      );
    }
    await markPurchaseOrderCancelled(t, id, ctx.scope.userId);
    await audit(t, ctx, {
      action: 'purchase.order.cancel',
      entityId: id,
      changes: { status: { from: before.status, to: 'CANCELLED' } },
    });
    return reload(t, id);
  });
}

// ---------- export ----------

export function exportPurchaseOrders(
  ctx: ServiceContext,
  query: PurchaseOrderExportQuery,
): Promise<PurchaseOrderHeaderRow[]> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const rows = await allPurchaseOrders(t, query);
    await audit(t, ctx, {
      action: 'purchase.order.export',
      changes: {
        filters: {
          q: query.q ?? null,
          status: query.status ?? null,
          supplierId: query.supplierId ?? null,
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
