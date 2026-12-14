/**
 * Opening Stock business rules (owner-approved 2026-12-09; life cycle in `core/documents.ts`):
 * - DRAFT: created, edited (full input) and deleted freely; no number, no stock;
 * - POST: takes the `OPS-MMYY-NNNN` number of the document date's month and posts every line IN
 *   to the document's warehouse through the core stock service, in ONE transaction;
 * - CANCEL: reverses the posted stock (`reverseStock`); refused with `insufficient_stock` when the
 *   stock it brought in was already used;
 * - one-time start balance per item + warehouse (owner): posting refuses an item that already has
 *   a POSTED opening stock in that warehouse on another document, or that already has any other
 *   stock movement there (opening stock comes first). Both are field errors on the line's item.
 *   The check runs AFTER the stock service has locked the item + warehouse balance rows, so two
 *   postings (or an opening stock and a GRN) racing over the same item cannot both pass it;
 * - one line per item, quantity decimals ≤ the unit's, active items and warehouse of the company
 *   for new selections (`stock-document-rules.ts`);
 * - every action is audited in its own transaction; another company's id is "not found" (404).
 */
import type { OpeningStock } from '@erp/shared';
import { changedFields, createdFields, writeAudit } from '../../../core/audit/audit.js';
import { AppError, fieldErrors, type FieldIssue } from '../../../core/http/app-error.js';
import type { ListPage } from '../../../core/list/list-page.js';
import { nextDocumentNumber } from '../../../core/numbering/numbering.service.js';
import { assertStockBins, lineBinChecks, toBinRef } from '../../../core/stock/bin-rules.js';
import { postStock, reverseStock } from '../../../core/stock/stock.service.js';
import type { RequestScope, ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import {
  allOpeningStocks,
  deleteOpeningStock,
  findOpeningStock,
  insertOpeningStock,
  itemsWithOtherMovements,
  listOpeningStocks,
  markOpeningStockCancelled,
  markOpeningStockPosted,
  openingStockLinesOf,
  postedOpeningNumbers,
  replaceOpeningStockLines,
  updateOpeningStock,
  type OpeningStockExportQuery,
  type OpeningStockHeaderRow,
  type OpeningStockLineRow,
  type OpeningStockListQuery,
} from './opening-stock.repo.js';
import {
  assertCancellable,
  assertDateRange,
  assertDraft,
  assertLines,
  assertWarehouse,
  lineSnapshot,
  withBinKeys,
} from '../stock-document-rules.js';

const ENTITY = 'openingStock';
const LABEL = 'opening stock';
const NOT_FOUND = 'This opening stock was not found. It may have been deleted.';

/** Parsed `openingStockInputSchema`. */
export interface OpeningStockBody {
  documentDate: string;
  warehouseId: string;
  notes: string | null;
  lines: { itemId: string; binId: string | null; qty: string }[];
}

export type OpeningStockRow = Omit<OpeningStock, 'lines'>;

export function toOpeningStockRow(row: OpeningStockHeaderRow): OpeningStockRow {
  return {
    id: row.id,
    number: row.number,
    documentDate: row.documentDate,
    status: row.status,
    warehouse: { id: row.warehouseId, code: row.warehouseCode, name: row.warehouseName },
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    postedAt: row.postedAt?.toISOString() ?? null,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
  };
}

function toOpeningStock(row: OpeningStockHeaderRow, lines: OpeningStockLineRow[]): OpeningStock {
  return {
    ...toOpeningStockRow(row),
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
    })),
  };
}

/** What the audit trail records of a draft: header fields and one text per line. */
function snapshot(
  header: { documentDate: string; warehouseId: string; notes: string | null },
  lines: readonly { itemId: string; binId: string | null; qty: string }[],
) {
  return {
    documentDate: header.documentDate,
    warehouseId: header.warehouseId,
    notes: header.notes,
    lines: lines.map(lineSnapshot),
  };
}

async function lockedDocument(t: TenantTx, id: string): Promise<OpeningStockHeaderRow> {
  const row = await findOpeningStock(t, id, { forUpdate: true });
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return row;
}

async function loadDocument(t: TenantTx, id: string): Promise<OpeningStock> {
  const row = await findOpeningStock(t, id);
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return toOpeningStock(row, await openingStockLinesOf(t, id));
}

export async function listOpeningStockPage(
  ctx: ServiceContext,
  query: OpeningStockListQuery,
): Promise<ListPage<OpeningStockRow>> {
  assertDateRange(query);
  const page = await withTenant(ctx.db, ctx.scope.companyId, (t) => listOpeningStocks(t, query));
  return { ...page, items: page.items.map(toOpeningStockRow) };
}

export function getOpeningStock(ctx: ServiceContext, id: string): Promise<OpeningStock> {
  return withTenant(ctx.db, ctx.scope.companyId, (t) => loadDocument(t, id));
}

/**
 * Saves a new draft inside an open tenant transaction (with its audit row) and returns its id.
 * Used by `createOpeningStock` and by the Excel import, which creates and posts many documents in
 * ONE transaction.
 */
export async function createOpeningStockIn(
  t: TenantTx,
  scope: RequestScope,
  input: OpeningStockBody,
): Promise<string> {
  await assertWarehouse(t, input.warehouseId);
  await assertLines(t, withBinKeys(input.lines));
  await assertStockBins(t, lineBinChecks(input.warehouseId, input.lines));
  const header = {
    documentDate: input.documentDate,
    warehouseId: input.warehouseId,
    notes: input.notes,
  };
  const id = await insertOpeningStock(t, header, scope.userId);
  await replaceOpeningStockLines(t, id, input.lines);
  await writeAudit(t.tx, scope, {
    action: 'inventory.openingStock.create',
    entityType: ENTITY,
    entityId: id,
    changes: createdFields(snapshot(header, input.lines)),
  });
  return id;
}

export function createOpeningStock(
  ctx: ServiceContext,
  input: OpeningStockBody,
): Promise<OpeningStock> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) =>
    loadDocument(t, await createOpeningStockIn(t, ctx.scope, input)),
  );
}

/** Full replacement of a draft's header and lines. Nothing changed: no write, no audit row. */
export function updateOpeningStockDraft(
  ctx: ServiceContext,
  id: string,
  input: OpeningStockBody,
): Promise<OpeningStock> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await lockedDocument(t, id);
    assertDraft(before.status, 'edit', LABEL);
    const beforeLines = await openingStockLinesOf(t, id);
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

    const header = {
      documentDate: input.documentDate,
      warehouseId: input.warehouseId,
      notes: input.notes,
    };
    const changes = changedFields(snapshot(before, beforeLines), snapshot(header, input.lines));
    if (!changes) return toOpeningStock(before, beforeLines);
    await updateOpeningStock(t, id, header, ctx.scope.userId);
    await replaceOpeningStockLines(t, id, input.lines);
    await writeAudit(t.tx, ctx.scope, {
      action: 'inventory.openingStock.update',
      entityType: ENTITY,
      entityId: id,
      changes,
    });
    return loadDocument(t, id);
  });
}

export function deleteOpeningStockDraft(ctx: ServiceContext, id: string): Promise<void> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await lockedDocument(t, id);
    assertDraft(before.status, 'delete', LABEL);
    const lines = await openingStockLinesOf(t, id);
    await deleteOpeningStock(t, id);
    await writeAudit(t.tx, ctx.scope, {
      action: 'inventory.openingStock.delete',
      entityType: ENTITY,
      entityId: id,
      changes: { deleted: snapshot(before, lines) },
    });
  });
}

/**
 * The one-time start balance rule, checked while the stock service holds the item + warehouse
 * balance locks (see the file comment).
 */
async function assertFirstOpening(
  t: TenantTx,
  document: OpeningStockHeaderRow,
  lines: readonly OpeningStockLineRow[],
): Promise<void> {
  const itemIds = lines.map((line) => line.itemId);
  const posted = await postedOpeningNumbers(t, document.warehouseId, itemIds, document.id);
  const moved = await itemsWithOtherMovements(t, document.warehouseId, itemIds);
  const where = document.warehouseName;
  const issues: FieldIssue[] = [];
  lines.forEach((line, index) => {
    const path = `lines.${String(index)}.itemId`;
    const number = posted.get(line.itemId);
    if (number !== undefined) {
      issues.push({
        path,
        code: 'opening_stock_exists',
        message: `${line.itemCode} already has opening stock in ${where} (${number}). Cancel that one first, or use a stock adjustment.`,
      });
    } else if (moved.has(line.itemId)) {
      issues.push({
        path,
        code: 'stock_already_moved',
        message: `${line.itemCode} already has stock movements in ${where}. Opening stock must come first; use a stock adjustment instead.`,
      });
    }
  });
  if (issues.length > 0) throw fieldErrors(issues);
}

/**
 * Posts a draft inside an open tenant transaction: number + stock IN + audit row. Returns the
 * number. Used by `postOpeningStock` and by the Excel import.
 */
export async function postOpeningStockIn(
  t: TenantTx,
  scope: RequestScope,
  id: string,
): Promise<string> {
  const document = await lockedDocument(t, id);
  assertDraft(document.status, 'post', LABEL);
  const lines = await openingStockLinesOf(t, id);
  // Posting is new stock work: the warehouse and every item must be active now.
  await assertWarehouse(t, document.warehouseId);
  await assertLines(t, withBinKeys(lines));

  await postStock(t, {
    documentType: 'openingStock',
    documentId: id,
    postingDate: document.documentDate,
    userId: scope.userId,
    lines: lines.map((line, index) => ({
      itemId: line.itemId,
      warehouseId: document.warehouseId,
      binId: line.binId,
      qty: line.qty,
      direction: 'IN',
      lineId: line.id,
      path: `lines.${String(index)}`,
    })),
  });
  await assertFirstOpening(t, document, lines);

  const number = await nextDocumentNumber(t, 'openingStock', document.documentDate);
  await markOpeningStockPosted(t, id, number, scope.userId);
  await writeAudit(t.tx, scope, {
    action: 'inventory.openingStock.post',
    entityType: ENTITY,
    entityId: id,
    changes: { number: { to: number }, status: { from: 'DRAFT', to: 'POSTED' } },
  });
  return number;
}

/** Posts a draft: number + stock IN, one transaction. */
export function postOpeningStock(ctx: ServiceContext, id: string): Promise<OpeningStock> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    await postOpeningStockIn(t, ctx.scope, id);
    return loadDocument(t, id);
  });
}

/** Cancels a posted document: its stock is reversed (blocked if already used). */
export function cancelOpeningStock(ctx: ServiceContext, id: string): Promise<OpeningStock> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const document = await lockedDocument(t, id);
    assertCancellable(document.status, LABEL);
    await reverseStock(t, {
      documentType: 'openingStock',
      documentId: id,
      userId: ctx.scope.userId,
    });
    await markOpeningStockCancelled(t, id, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: 'inventory.openingStock.cancel',
      entityType: ENTITY,
      entityId: id,
      changes: { number: document.number, status: { from: 'POSTED', to: 'CANCELLED' } },
    });
    return loadDocument(t, id);
  });
}

/** Every header of the current filters (all pages), audited as one export. */
export function exportOpeningStocks(
  ctx: ServiceContext,
  query: OpeningStockExportQuery,
): Promise<OpeningStockHeaderRow[]> {
  assertDateRange(query);
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const rows = await allOpeningStocks(t, query);
    await writeAudit(t.tx, ctx.scope, {
      action: 'inventory.openingStock.export',
      entityType: ENTITY,
      changes: {
        filters: {
          q: query.q ?? null,
          status: query.status ?? null,
          warehouseId: query.warehouseId ?? null,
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
