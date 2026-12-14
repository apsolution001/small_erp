/**
 * Stock Transfer business rules (stock-movement skill; life cycle in `core/documents.ts`):
 * - DRAFT: created, edited (full input) and deleted freely; no number, no stock;
 * - the FROM and TO warehouses must differ (field error on `toWarehouseId`), except for a
 *   bin-to-bin move inside one warehouse that uses bins (each line's two bins must differ,
 *   `stock_transfer_lines_bins_differ_ck` is the database's net); both must be ACTIVE
 *   warehouses of the session's company when newly selected (a value already saved on a draft may
 *   stay while it is edited);
 * - lines follow the inventory line rules (`stock-document-rules.ts`): active items of the
 *   company, the unit's decimals, one line per item;
 * - POST: takes the `STR-MMYY-NNNN` number of the document date's month and posts, for every line,
 *   an OUT of the FROM warehouse and an IN to the TO warehouse through the core stock service, in
 *   ONE transaction. A line needing more than the FROM warehouse holds is refused
 *   (`insufficient_stock`, with the line paths in `details.shortages`); nothing is written and no
 *   number is used. Posting is new stock work, so both warehouses and every item must be active then;
 * - CANCEL: reverses both rows of every line (stock goes back to FROM); refused with
 *   `insufficient_stock` when the stock already moved out of the TO warehouse;
 * - every action is audited in its own transaction; another company's id is "not found" (404).
 */
import type { StockTransfer } from '@erp/shared';
import { changedFields, createdFields, writeAudit } from '../../../core/audit/audit.js';
import { AppError, fieldErrors, type FieldIssue } from '../../../core/http/app-error.js';
import type { ListPage } from '../../../core/list/list-page.js';
import { assertActiveReferences } from '../../../core/masters/active-reference.js';
import { nextDocumentNumber } from '../../../core/numbering/numbering.service.js';
import { assertStockBins, lineBinChecks, toBinRef } from '../../../core/stock/bin-rules.js';
import { postStock, reverseStock } from '../../../core/stock/stock.service.js';
import type { StockLine } from '../../../core/stock/stock.types.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { findWarehouse, findWarehouseReference } from '../../masters/warehouse/warehouse.repo.js';
import {
  assertCancellable,
  assertDateRange,
  assertDraft,
  assertLines,
  binKeyOf,
  storedQty,
} from '../stock-document-rules.js';
import {
  allTransfers,
  deleteTransfer,
  findTransfer,
  insertTransfer,
  listTransfers,
  markTransferCancelled,
  markTransferPosted,
  replaceTransferLines,
  transferLinesOf,
  updateTransfer,
  type TransferExportQuery,
  type TransferHeaderRow,
  type TransferHeaderValues,
  type TransferLineRow,
  type TransferLineValues,
  type TransferListQuery,
} from './stock-transfer.repo.js';

const ENTITY = 'stockTransfer';
const LABEL = 'stock transfer';
const NOT_FOUND = 'This stock transfer was not found. It may have been deleted.';

/** Parsed `stockTransferInputSchema`. */
export interface TransferBody extends TransferHeaderValues {
  lines: TransferLineValues[];
}

export type StockTransferRow = Omit<StockTransfer, 'lines'>;

export function toTransferRow(row: TransferHeaderRow): StockTransferRow {
  return {
    id: row.id,
    number: row.number,
    documentDate: row.documentDate,
    status: row.status,
    fromWarehouse: {
      id: row.fromWarehouseId,
      code: row.fromWarehouseCode,
      name: row.fromWarehouseName,
    },
    toWarehouse: { id: row.toWarehouseId, code: row.toWarehouseCode, name: row.toWarehouseName },
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    postedAt: row.postedAt?.toISOString() ?? null,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
  };
}

function toTransfer(row: TransferHeaderRow, lines: TransferLineRow[]): StockTransfer {
  return {
    ...toTransferRow(row),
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
      fromBin: toBinRef({
        binId: line.fromBinId,
        binCode: line.fromBinCode,
        binName: line.fromBinName,
      }),
      toBin: toBinRef({ binId: line.toBinId, binCode: line.toBinCode, binName: line.toBinName }),
      qty: line.qty,
    })),
  };
}

function headerOf(input: TransferHeaderValues): TransferHeaderValues {
  return {
    documentDate: input.documentDate,
    fromWarehouseId: input.fromWarehouseId,
    toWarehouseId: input.toWarehouseId,
    notes: input.notes,
  };
}

/**
 * What the audit trail records of a draft: header fields and `<item id> <qty>` per line, plus
 * ` @<from bin>><to bin>` when the line has a bin.
 */
function snapshot(header: TransferHeaderValues, lines: readonly TransferLineValues[]) {
  return {
    ...headerOf(header),
    lines: lines.map((line) => {
      const text = `${line.itemId} ${storedQty(line.qty)}`;
      const bins = binKeyOf(line.fromBinId, line.toBinId);
      return bins === null ? text : `${text} @${bins}`;
    }),
  };
}

function withTransferBinKeys<L extends TransferLineValues>(lines: readonly L[]) {
  return lines.map((line) => ({ ...line, binKey: binKeyOf(line.fromBinId, line.toBinId) }));
}

/**
 * The two warehouses differ, or are the same warehouse that uses bins (a bin-to-bin move); each is
 * an active warehouse of the company unless it is the one already saved in that field (`saved`, on
 * an edit).
 */
async function assertWarehouses(
  t: TenantTx,
  header: Pick<TransferHeaderValues, 'fromWarehouseId' | 'toWarehouseId'>,
  saved?: Pick<TransferHeaderValues, 'fromWarehouseId' | 'toWarehouseId'>,
): Promise<void> {
  if (header.fromWarehouseId === header.toWarehouseId) {
    const warehouse = await findWarehouse(t, header.fromWarehouseId);
    if (warehouse && !warehouse.usesBins) {
      throw fieldErrors([
        {
          path: 'toWarehouseId',
          code: 'same_warehouse',
          message:
            'Choose a different warehouse to move the stock to. Moving inside one warehouse is only for warehouses that use bins.',
        },
      ]);
    }
  }
  await assertActiveReferences([
    {
      path: 'fromWarehouseId',
      label: 'Warehouse',
      id: header.fromWarehouseId,
      savedId: saved?.fromWarehouseId,
      load: (id) => findWarehouseReference(t, id),
    },
    {
      path: 'toWarehouseId',
      label: 'Warehouse',
      id: header.toWarehouseId,
      savedId: saved?.toWarehouseId,
      load: (id) => findWarehouseReference(t, id),
    },
  ]);
}

/**
 * The bin rule on both sides of every line (`fromBinId` in the FROM warehouse, `toBinId` in the TO
 * warehouse), and, for a bin-to-bin move inside one warehouse, two different bins per line. Bins
 * already saved on the draft (`saved`) stay allowed even if inactive.
 */
async function assertTransferBins(
  t: TenantTx,
  header: Pick<TransferHeaderValues, 'fromWarehouseId' | 'toWarehouseId'>,
  lines: readonly TransferLineValues[],
  saved: readonly TransferLineValues[] = [],
): Promise<void> {
  if (header.fromWarehouseId === header.toWarehouseId) {
    const issues: FieldIssue[] = [];
    lines.forEach((line, index) => {
      if (line.fromBinId !== null && line.fromBinId === line.toBinId) {
        issues.push({
          path: `lines.${String(index)}.toBinId`,
          code: 'same_bin',
          message: 'Choose a different bin to move the stock to.',
        });
      }
    });
    if (issues.length > 0) throw fieldErrors(issues);
  }
  const savedBins = saved.flatMap((line) => [line.fromBinId, line.toBinId]);
  const from = lineBinChecks(
    header.fromWarehouseId,
    lines.map((line) => ({ binId: line.fromBinId })),
    savedBins,
  ).map((check) => ({ ...check, path: check.path.replace(/binId$/, 'fromBinId') }));
  const to = lineBinChecks(
    header.toWarehouseId,
    lines.map((line) => ({ binId: line.toBinId })),
    savedBins,
  ).map((check) => ({ ...check, path: check.path.replace(/binId$/, 'toBinId') }));
  await assertStockBins(t, [...from, ...to]);
}

/** Every line moves OUT of FROM and IN to TO; both rows carry the line id and the line's path. */
function stockLinesOf(document: TransferHeaderRow, lines: readonly TransferLineRow[]): StockLine[] {
  return lines.flatMap((line, index): StockLine[] => {
    const path = `lines.${String(index)}`;
    return [
      {
        itemId: line.itemId,
        warehouseId: document.fromWarehouseId,
        binId: line.fromBinId,
        binPath: `${path}.fromBinId`,
        qty: line.qty,
        direction: 'OUT',
        lineId: line.id,
        path,
      },
      {
        itemId: line.itemId,
        warehouseId: document.toWarehouseId,
        binId: line.toBinId,
        binPath: `${path}.toBinId`,
        qty: line.qty,
        direction: 'IN',
        lineId: line.id,
        path,
      },
    ];
  });
}

async function lockedDocument(t: TenantTx, id: string): Promise<TransferHeaderRow> {
  const row = await findTransfer(t, id, { forUpdate: true });
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return row;
}

async function loadDocument(t: TenantTx, id: string): Promise<StockTransfer> {
  const row = await findTransfer(t, id);
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return toTransfer(row, await transferLinesOf(t, id));
}

export async function listTransferPage(
  ctx: ServiceContext,
  query: TransferListQuery,
): Promise<ListPage<StockTransferRow>> {
  assertDateRange(query);
  const page = await withTenant(ctx.db, ctx.scope.companyId, (t) => listTransfers(t, query));
  return { ...page, items: page.items.map(toTransferRow) };
}

export function getTransfer(ctx: ServiceContext, id: string): Promise<StockTransfer> {
  return withTenant(ctx.db, ctx.scope.companyId, (t) => loadDocument(t, id));
}

export function createTransfer(ctx: ServiceContext, input: TransferBody): Promise<StockTransfer> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    await assertWarehouses(t, input);
    await assertLines(t, withTransferBinKeys(input.lines));
    await assertTransferBins(t, input, input.lines);
    const id = await insertTransfer(t, headerOf(input), ctx.scope.userId);
    await replaceTransferLines(t, id, input.lines);
    await writeAudit(t.tx, ctx.scope, {
      action: 'inventory.stockTransfer.create',
      entityType: ENTITY,
      entityId: id,
      changes: createdFields(snapshot(input, input.lines)),
    });
    return loadDocument(t, id);
  });
}

/** Full replacement of a draft's header and lines. Nothing changed: no write, no audit row. */
export function updateTransferDraft(
  ctx: ServiceContext,
  id: string,
  input: TransferBody,
): Promise<StockTransfer> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await lockedDocument(t, id);
    assertDraft(before.status, 'edit', LABEL);
    const beforeLines = await transferLinesOf(t, id);
    await assertWarehouses(t, input, before);
    await assertLines(
      t,
      withTransferBinKeys(input.lines),
      new Set(beforeLines.map((line) => line.itemId)),
    );
    await assertTransferBins(t, input, input.lines, beforeLines);

    const changes = changedFields(snapshot(before, beforeLines), snapshot(input, input.lines));
    if (!changes) return toTransfer(before, beforeLines);
    await updateTransfer(t, id, headerOf(input), ctx.scope.userId);
    await replaceTransferLines(t, id, input.lines);
    await writeAudit(t.tx, ctx.scope, {
      action: 'inventory.stockTransfer.update',
      entityType: ENTITY,
      entityId: id,
      changes,
    });
    return loadDocument(t, id);
  });
}

export function deleteTransferDraft(ctx: ServiceContext, id: string): Promise<void> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await lockedDocument(t, id);
    assertDraft(before.status, 'delete', LABEL);
    const lines = await transferLinesOf(t, id);
    await deleteTransfer(t, id);
    await writeAudit(t.tx, ctx.scope, {
      action: 'inventory.stockTransfer.delete',
      entityType: ENTITY,
      entityId: id,
      changes: { deleted: snapshot(before, lines) },
    });
  });
}

/** Posts a draft: number + OUT of FROM + IN to TO, one transaction. Negative stock is refused. */
export function postTransfer(ctx: ServiceContext, id: string): Promise<StockTransfer> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const document = await lockedDocument(t, id);
    assertDraft(document.status, 'post', LABEL);
    const lines = await transferLinesOf(t, id);
    // Posting is new stock work: both warehouses and every item must be active now, and the line
    // rules are checked again on what is actually posted.
    await assertWarehouses(t, document);
    await assertLines(t, withTransferBinKeys(lines));
    await assertTransferBins(t, document, lines);

    await postStock(t, {
      documentType: 'stockTransfer',
      documentId: id,
      postingDate: document.documentDate,
      userId: ctx.scope.userId,
      lines: stockLinesOf(document, lines),
    });

    const number = await nextDocumentNumber(t, 'stockTransfer', document.documentDate);
    await markTransferPosted(t, id, number, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: 'inventory.stockTransfer.post',
      entityType: ENTITY,
      entityId: id,
      changes: { number: { to: number }, status: { from: 'DRAFT', to: 'POSTED' } },
    });
    return loadDocument(t, id);
  });
}

/** Cancels a posted transfer: both rows of every line are reversed (blocked if TO ran short). */
export function cancelTransfer(ctx: ServiceContext, id: string): Promise<StockTransfer> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const document = await lockedDocument(t, id);
    assertCancellable(document.status, LABEL);
    await reverseStock(t, {
      documentType: 'stockTransfer',
      documentId: id,
      userId: ctx.scope.userId,
    });
    await markTransferCancelled(t, id, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: 'inventory.stockTransfer.cancel',
      entityType: ENTITY,
      entityId: id,
      changes: { number: document.number, status: { from: 'POSTED', to: 'CANCELLED' } },
    });
    return loadDocument(t, id);
  });
}

/** Every header of the current filters (all pages), audited as one export. */
export function exportTransfers(
  ctx: ServiceContext,
  query: TransferExportQuery,
): Promise<TransferHeaderRow[]> {
  assertDateRange(query);
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const rows = await allTransfers(t, query);
    await writeAudit(t.tx, ctx.scope, {
      action: 'inventory.stockTransfer.export',
      entityType: ENTITY,
      changes: {
        filters: {
          q: query.q ?? null,
          status: query.status ?? null,
          fromWarehouseId: query.fromWarehouseId ?? null,
          toWarehouseId: query.toWarehouseId ?? null,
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
