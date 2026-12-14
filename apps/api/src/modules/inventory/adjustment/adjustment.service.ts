/**
 * Stock Adjustment business rules (owner-approved 2026-12-09; life cycle in `core/documents.ts`):
 * - DRAFT: created, edited (full input) and deleted freely; no number, no stock;
 * - POST: takes the `ADJ-MMYY-NNNN` number of the document date's month and posts every line
 *   (IN = add, OUT = remove) to the document's warehouse through the core stock service, in ONE
 *   transaction. A remove that would take stock below zero is refused (`insufficient_stock`,
 *   with the line paths in `details.shortages`);
 * - one line per item: the same item on two lines is a field error, so a remove can never hide
 *   behind an add of the same item (the stock service nets lines of one item for its check);
 * - CANCEL: reverses the posted stock; refused with `insufficient_stock` when the stock an add
 *   brought in was already used;
 * - `reason` is a fixed backend list; quantity decimals ≤ the unit's; active items and warehouse
 *   of the company for new selections (`stock-document-rules.ts`);
 * - every action is audited in its own transaction; another company's id is "not found" (404).
 */
import type { StockAdjustment } from '@erp/shared';
import { changedFields, createdFields, writeAudit } from '../../../core/audit/audit.js';
import { AppError } from '../../../core/http/app-error.js';
import type { ListPage } from '../../../core/list/list-page.js';
import { nextDocumentNumber } from '../../../core/numbering/numbering.service.js';
import { assertStockBins, lineBinChecks, toBinRef } from '../../../core/stock/bin-rules.js';
import { postStock, reverseStock } from '../../../core/stock/stock.service.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import {
  assertCancellable,
  assertDateRange,
  assertDraft,
  assertLines,
  assertWarehouse,
  lineSnapshot,
  withBinKeys,
} from '../stock-document-rules.js';
import {
  adjustmentLinesOf,
  allAdjustments,
  deleteAdjustment,
  findAdjustment,
  insertAdjustment,
  listAdjustments,
  markAdjustmentCancelled,
  markAdjustmentPosted,
  replaceAdjustmentLines,
  updateAdjustment,
  type AdjustmentExportQuery,
  type AdjustmentHeaderRow,
  type AdjustmentHeaderValues,
  type AdjustmentLineRow,
  type AdjustmentLineValues,
  type AdjustmentListQuery,
} from './adjustment.repo.js';

const ENTITY = 'stockAdjustment';
const LABEL = 'stock adjustment';
const NOT_FOUND = 'This stock adjustment was not found. It may have been deleted.';

/** Parsed `stockAdjustmentInputSchema`. */
export interface AdjustmentBody extends AdjustmentHeaderValues {
  lines: AdjustmentLineValues[];
}

export type StockAdjustmentRow = Omit<StockAdjustment, 'lines'>;

export function toAdjustmentRow(row: AdjustmentHeaderRow): StockAdjustmentRow {
  return {
    id: row.id,
    number: row.number,
    documentDate: row.documentDate,
    status: row.status,
    warehouse: { id: row.warehouseId, code: row.warehouseCode, name: row.warehouseName },
    reason: row.reason,
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    postedAt: row.postedAt?.toISOString() ?? null,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
  };
}

function toAdjustment(row: AdjustmentHeaderRow, lines: AdjustmentLineRow[]): StockAdjustment {
  return {
    ...toAdjustmentRow(row),
    lines: lines.map((line) => ({
      id: line.id,
      lineNo: line.lineNo,
      item: {
        id: line.itemId,
        code: line.itemCode,
        name: line.itemName,
        uomCode: line.uomCode,
        uomDecimals: line.uomDecimals,
      },
      bin: toBinRef(line),
      qty: line.qty,
      direction: line.direction,
    })),
  };
}

function headerOf(input: AdjustmentHeaderValues): AdjustmentHeaderValues {
  return {
    documentDate: input.documentDate,
    warehouseId: input.warehouseId,
    reason: input.reason,
    notes: input.notes,
  };
}

/** What the audit trail records of a draft: header fields and `<IN|OUT> <item id> <qty>`. */
function snapshot(header: AdjustmentHeaderValues, lines: readonly AdjustmentLineValues[]) {
  return {
    ...headerOf(header),
    lines: lines.map((line) => `${line.direction} ${lineSnapshot(line)}`),
  };
}

async function lockedDocument(t: TenantTx, id: string): Promise<AdjustmentHeaderRow> {
  const row = await findAdjustment(t, id, { forUpdate: true });
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return row;
}

async function loadDocument(t: TenantTx, id: string): Promise<StockAdjustment> {
  const row = await findAdjustment(t, id);
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return toAdjustment(row, await adjustmentLinesOf(t, id));
}

export async function listAdjustmentPage(
  ctx: ServiceContext,
  query: AdjustmentListQuery,
): Promise<ListPage<StockAdjustmentRow>> {
  assertDateRange(query);
  const page = await withTenant(ctx.db, ctx.scope.companyId, (t) => listAdjustments(t, query));
  return { ...page, items: page.items.map(toAdjustmentRow) };
}

export function getAdjustment(ctx: ServiceContext, id: string): Promise<StockAdjustment> {
  return withTenant(ctx.db, ctx.scope.companyId, (t) => loadDocument(t, id));
}

export function createAdjustment(
  ctx: ServiceContext,
  input: AdjustmentBody,
): Promise<StockAdjustment> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    await assertWarehouse(t, input.warehouseId);
    await assertLines(t, withBinKeys(input.lines));
    await assertStockBins(t, lineBinChecks(input.warehouseId, input.lines));
    const id = await insertAdjustment(t, headerOf(input), ctx.scope.userId);
    await replaceAdjustmentLines(t, id, input.lines);
    await writeAudit(t.tx, ctx.scope, {
      action: 'inventory.adjustment.create',
      entityType: ENTITY,
      entityId: id,
      changes: createdFields(snapshot(input, input.lines)),
    });
    return loadDocument(t, id);
  });
}

/** Full replacement of a draft's header and lines. Nothing changed: no write, no audit row. */
export function updateAdjustmentDraft(
  ctx: ServiceContext,
  id: string,
  input: AdjustmentBody,
): Promise<StockAdjustment> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await lockedDocument(t, id);
    assertDraft(before.status, 'edit', LABEL);
    const beforeLines = await adjustmentLinesOf(t, id);
    await assertWarehouse(t, input.warehouseId, before.warehouseId);
    await assertLines(t, withBinKeys(input.lines), new Set(beforeLines.map((line) => line.itemId)));
    await assertStockBins(
      t,
      lineBinChecks(
        input.warehouseId,
        input.lines,
        beforeLines.map((line) => line.binId),
      ),
    );

    const changes = changedFields(snapshot(before, beforeLines), snapshot(input, input.lines));
    if (!changes) return toAdjustment(before, beforeLines);
    await updateAdjustment(t, id, headerOf(input), ctx.scope.userId);
    await replaceAdjustmentLines(t, id, input.lines);
    await writeAudit(t.tx, ctx.scope, {
      action: 'inventory.adjustment.update',
      entityType: ENTITY,
      entityId: id,
      changes,
    });
    return loadDocument(t, id);
  });
}

export function deleteAdjustmentDraft(ctx: ServiceContext, id: string): Promise<void> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await lockedDocument(t, id);
    assertDraft(before.status, 'delete', LABEL);
    const lines = await adjustmentLinesOf(t, id);
    await deleteAdjustment(t, id);
    await writeAudit(t.tx, ctx.scope, {
      action: 'inventory.adjustment.delete',
      entityType: ENTITY,
      entityId: id,
      changes: { deleted: snapshot(before, lines) },
    });
  });
}

/** Posts a draft: number + stock IN / OUT, one transaction. Negative stock is refused. */
export function postAdjustment(ctx: ServiceContext, id: string): Promise<StockAdjustment> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const document = await lockedDocument(t, id);
    assertDraft(document.status, 'post', LABEL);
    const lines = await adjustmentLinesOf(t, id);
    // Posting is new stock work: the warehouse and every item must be active now, and the
    // one-line-per-item rule is checked again on what is actually posted.
    await assertWarehouse(t, document.warehouseId);
    await assertLines(t, withBinKeys(lines));

    await postStock(t, {
      documentType: 'stockAdjustment',
      documentId: id,
      postingDate: document.documentDate,
      userId: ctx.scope.userId,
      lines: lines.map((line, index) => ({
        itemId: line.itemId,
        warehouseId: document.warehouseId,
        binId: line.binId,
        qty: line.qty,
        direction: line.direction,
        lineId: line.id,
        path: `lines.${String(index)}`,
      })),
    });

    const number = await nextDocumentNumber(t, 'stockAdjustment', document.documentDate);
    await markAdjustmentPosted(t, id, number, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: 'inventory.adjustment.post',
      entityType: ENTITY,
      entityId: id,
      changes: { number: { to: number }, status: { from: 'DRAFT', to: 'POSTED' } },
    });
    return loadDocument(t, id);
  });
}

/** Cancels a posted document: its stock is reversed (blocked if that would go negative). */
export function cancelAdjustment(ctx: ServiceContext, id: string): Promise<StockAdjustment> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const document = await lockedDocument(t, id);
    assertCancellable(document.status, LABEL);
    await reverseStock(t, {
      documentType: 'stockAdjustment',
      documentId: id,
      userId: ctx.scope.userId,
    });
    await markAdjustmentCancelled(t, id, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: 'inventory.adjustment.cancel',
      entityType: ENTITY,
      entityId: id,
      changes: { number: document.number, status: { from: 'POSTED', to: 'CANCELLED' } },
    });
    return loadDocument(t, id);
  });
}

/** Every header of the current filters (all pages), audited as one export. */
export function exportAdjustments(
  ctx: ServiceContext,
  query: AdjustmentExportQuery,
): Promise<AdjustmentHeaderRow[]> {
  assertDateRange(query);
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const rows = await allAdjustments(t, query);
    await writeAudit(t.tx, ctx.scope, {
      action: 'inventory.adjustment.export',
      entityType: ENTITY,
      changes: {
        filters: {
          q: query.q ?? null,
          status: query.status ?? null,
          warehouseId: query.warehouseId ?? null,
          reason: query.reason ?? null,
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
