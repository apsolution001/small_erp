/**
 * Daily Production Entry business rules (`daily-production-entry` skill; life cycle in
 * `core/documents.ts`):
 * - DRAFT: created, edited (full input) and deleted freely; no number, no stock;
 * - POST: takes the `PRD-MMYY-NNNN` number of the document date's month and moves stock through
 *   the core stock service, in ONE transaction: finished goods IN to the FG warehouse, raw material
 *   OUT of the RM warehouse, scrap IN to the FG warehouse (owner, 2026-12-09). Raw material that
 *   would take stock below zero is refused (`insufficient_stock`, naming the item, the warehouse and
 *   the available quantity, with the line paths in `details.shortages`); nothing is saved then and
 *   no number is used;
 * - CANCEL: reverses the posted stock; refused with `insufficient_stock` when finished goods or
 *   scrap it brought in were already used;
 * - section item types, active references and unit decimals: `daily-production.rules.ts`;
 * - "Copy to New" creates a NEW draft with the same items and warehouses (a plain create); the
 *   original never changes;
 * - every action is audited in its own transaction; another company's id is "not found" (404).
 */
import {
  PRODUCTION_TEMPLATES_LIMIT,
  type DailyProduction,
  type DailyProductionLine,
  type DailyProductionRow,
  type DailyProductionTemplate,
} from '@erp/shared';
import { changedFields, createdFields, writeAudit } from '../../../core/audit/audit.js';
import { AppError } from '../../../core/http/app-error.js';
import type { ListPage } from '../../../core/list/list-page.js';
import { nextDocumentNumber } from '../../../core/numbering/numbering.service.js';
import { toBinRef } from '../../../core/stock/bin-rules.js';
import { postStock, reverseStock } from '../../../core/stock/stock.service.js';
import type { StockLine } from '../../../core/stock/stock.types.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import {
  assertCancellable,
  assertDateRange,
  assertDraft,
  lineSnapshot,
} from '../../inventory/stock-document-rules.js';
import {
  allProductionEntries,
  deleteProductionEntry,
  findProductionEntry,
  insertProductionEntry,
  listProductionEntries,
  markProductionCancelled,
  markProductionPosted,
  productionLinesOf,
  replaceProductionLines,
  updateProductionEntry,
  type ProductionExportQuery,
  type ProductionHeaderRow,
  type ProductionHeaderValues,
  type ProductionLineRow,
  type ProductionLineValues,
  type ProductionListQuery,
} from './daily-production.repo.js';
import { latestProductionTemplates } from './daily-production-templates.repo.js';
import {
  assertProductionBins,
  assertProductionLines,
  assertProductionReferences,
  flattenLines,
  sectionOf,
  type ProductionLinesInput,
  type SectionLine,
} from './daily-production.rules.js';

const ENTITY = 'dailyProduction';
const LABEL = 'production entry';
const NOT_FOUND = 'This production entry was not found. It may have been deleted.';

/** Parsed `dailyProductionInputSchema`. */
export interface ProductionBody extends ProductionHeaderValues {
  fgLines: SectionLine[];
  rmLines: SectionLine[];
  scrapLines: SectionLine[];
}

/** A header for the list and the export: what was made, in line order. */
export interface ProductionListRow extends ProductionHeaderRow {
  finishedGoods: ProductionLineRow[];
}

function toLine(line: ProductionLineRow): DailyProductionLine {
  return {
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
  };
}

function toHeader(row: ProductionHeaderRow) {
  return {
    id: row.id,
    number: row.number,
    documentDate: row.documentDate,
    status: row.status,
    shift:
      row.shiftId === null || row.shiftName === null
        ? null
        : { id: row.shiftId, name: row.shiftName },
    rmWarehouse: { id: row.rmWarehouseId, code: row.rmWarehouseCode, name: row.rmWarehouseName },
    fgWarehouse: { id: row.fgWarehouseId, code: row.fgWarehouseCode, name: row.fgWarehouseName },
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    postedAt: row.postedAt?.toISOString() ?? null,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
  };
}

function toRow(row: ProductionListRow): DailyProductionRow {
  return {
    ...toHeader(row),
    finishedGoods: row.finishedGoods.map((line) => {
      const { item, qty } = toLine(line);
      return { item, qty };
    }),
  };
}

function toEntry(row: ProductionHeaderRow, lines: readonly ProductionLineRow[]): DailyProduction {
  const of = (kind: ProductionLineRow['kind']) =>
    lines.filter((line) => line.kind === kind).map(toLine);
  return { ...toHeader(row), fgLines: of('FG'), rmLines: of('RM'), scrapLines: of('SCRAP') };
}

function headerOf(input: ProductionHeaderValues): ProductionHeaderValues {
  return {
    documentDate: input.documentDate,
    shiftId: input.shiftId,
    rmWarehouseId: input.rmWarehouseId,
    fgWarehouseId: input.fgWarehouseId,
    notes: input.notes,
  };
}

/** What the audit trail records of a draft: header fields and `<FG|RM|SCRAP> <item id> <qty>`. */
function snapshot(header: ProductionHeaderValues, lines: readonly ProductionLineValues[]) {
  return {
    ...headerOf(header),
    lines: lines.map((line) => `${line.kind} ${lineSnapshot(line)}`),
  };
}

/** Saved lines as the rules' section input (for re-checking what is actually posted). */
function sectionsOf(lines: readonly ProductionLineRow[]): ProductionLinesInput {
  const of = (kind: ProductionLineRow['kind']) =>
    lines
      .filter((line) => line.kind === kind)
      .map(({ itemId, binId, qty }) => ({ itemId, binId, qty }));
  return { fgLines: of('FG'), rmLines: of('RM'), scrapLines: of('SCRAP') };
}

/**
 * The stock movements of an entry (owner, 2026-12-09): FG IN and scrap IN to the FG warehouse, RM
 * OUT of the RM warehouse. Each carries its request path (`rmLines.0`) for shortage details.
 */
export function productionStockLines(
  header: Pick<ProductionHeaderValues, 'rmWarehouseId' | 'fgWarehouseId'>,
  lines: readonly ProductionLineRow[],
): StockLine[] {
  return lines.map((line) => ({
    itemId: line.itemId,
    warehouseId: line.kind === 'RM' ? header.rmWarehouseId : header.fgWarehouseId,
    binId: line.binId,
    qty: line.qty,
    direction: line.kind === 'RM' ? 'OUT' : 'IN',
    lineId: line.id,
    path: `${sectionOf(line.kind)}.${String(line.lineNo - 1)}`,
  }));
}

async function lockedEntry(t: TenantTx, id: string): Promise<ProductionHeaderRow> {
  const row = await findProductionEntry(t, id, { forUpdate: true });
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return row;
}

async function loadEntry(t: TenantTx, id: string): Promise<DailyProduction> {
  const row = await findProductionEntry(t, id);
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return toEntry(row, await productionLinesOf(t, [id]));
}

/** The finished-good lines of the given entries, by entry id (one query per batch). */
async function finishedGoodsOf(
  t: TenantTx,
  headers: readonly ProductionHeaderRow[],
): Promise<ProductionListRow[]> {
  const BATCH = 1000;
  const byEntry = new Map<string, ProductionLineRow[]>();
  for (let start = 0; start < headers.length; start += BATCH) {
    const ids = headers.slice(start, start + BATCH).map((row) => row.id);
    for (const line of await productionLinesOf(t, ids, 'FG')) {
      const list = byEntry.get(line.documentId) ?? [];
      list.push(line);
      byEntry.set(line.documentId, list);
    }
  }
  return headers.map((row) => ({ ...row, finishedGoods: byEntry.get(row.id) ?? [] }));
}

export async function listProductionPage(
  ctx: ServiceContext,
  query: ProductionListQuery,
): Promise<ListPage<DailyProductionRow>> {
  assertDateRange(query);
  const page = await withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const headers = await listProductionEntries(t, query);
    return { ...headers, items: await finishedGoodsOf(t, headers.items) };
  });
  return { ...page, items: page.items.map(toRow) };
}

/** The items of one section, each once, in line order. */
function sectionItems(lines: readonly ProductionLineRow[], kind: ProductionLineRow['kind']) {
  const byId = new Map<string, DailyProductionLine['item']>();
  for (const line of lines) {
    if (line.kind === kind && !byId.has(line.itemId)) byId.set(line.itemId, toLine(line).item);
  }
  return [...byId.values()];
}

/** Earlier productions to start a new entry from: one per set of items, newest first. */
export function listProductionTemplates(
  ctx: ServiceContext,
): Promise<{ items: DailyProductionTemplate[] }> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const entries = await latestProductionTemplates(t, PRODUCTION_TEMPLATES_LIMIT);
    const lines = await productionLinesOf(
      t,
      entries.map((entry) => entry.id),
    );
    return {
      items: entries.map((entry) => {
        const own = lines.filter((line) => line.documentId === entry.id);
        return {
          entryId: entry.id,
          number: entry.number,
          documentDate: entry.documentDate,
          finishedGoods: sectionItems(own, 'FG'),
          rawMaterials: sectionItems(own, 'RM'),
          scrap: sectionItems(own, 'SCRAP'),
        };
      }),
    };
  });
}

export function getProductionEntry(ctx: ServiceContext, id: string): Promise<DailyProduction> {
  return withTenant(ctx.db, ctx.scope.companyId, (t) => loadEntry(t, id));
}

export function createProductionEntry(
  ctx: ServiceContext,
  input: ProductionBody,
): Promise<DailyProduction> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    await assertProductionReferences(t, input);
    await assertProductionLines(t, input);
    await assertProductionBins(t, input);
    const lines = flattenLines(input);
    const id = await insertProductionEntry(t, headerOf(input), ctx.scope.userId);
    await replaceProductionLines(t, id, lines);
    await writeAudit(t.tx, ctx.scope, {
      action: 'production.dailyProduction.create',
      entityType: ENTITY,
      entityId: id,
      changes: createdFields(snapshot(input, lines)),
    });
    return loadEntry(t, id);
  });
}

/** Full replacement of a draft's header and lines. Nothing changed: no write, no audit row. */
export function updateProductionDraft(
  ctx: ServiceContext,
  id: string,
  input: ProductionBody,
): Promise<DailyProduction> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await lockedEntry(t, id);
    assertDraft(before.status, 'edit', LABEL);
    const beforeLines = await productionLinesOf(t, [id]);
    await assertProductionReferences(t, input, before);
    await assertProductionLines(t, input, new Set(beforeLines.map((line) => line.itemId)));
    await assertProductionBins(
      t,
      input,
      beforeLines.map((line) => line.binId),
    );

    const lines = flattenLines(input);
    const changes = changedFields(snapshot(before, beforeLines), snapshot(input, lines));
    if (!changes) return toEntry(before, beforeLines);
    await updateProductionEntry(t, id, headerOf(input), ctx.scope.userId);
    await replaceProductionLines(t, id, lines);
    await writeAudit(t.tx, ctx.scope, {
      action: 'production.dailyProduction.update',
      entityType: ENTITY,
      entityId: id,
      changes,
    });
    return loadEntry(t, id);
  });
}

export function deleteProductionDraft(ctx: ServiceContext, id: string): Promise<void> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await lockedEntry(t, id);
    assertDraft(before.status, 'delete', LABEL);
    const lines = await productionLinesOf(t, [id]);
    await deleteProductionEntry(t, id);
    await writeAudit(t.tx, ctx.scope, {
      action: 'production.dailyProduction.delete',
      entityType: ENTITY,
      entityId: id,
      changes: { deleted: snapshot(before, lines) },
    });
  });
}

/** Posts a draft: number + FG / scrap IN, RM OUT, one transaction. Negative stock is refused. */
export function postProductionEntry(ctx: ServiceContext, id: string): Promise<DailyProduction> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const entry = await lockedEntry(t, id);
    assertDraft(entry.status, 'post', LABEL);
    const lines = await productionLinesOf(t, [id]);
    // Posting is new stock work: the shift, both warehouses and every item must be active now, and every
    // item must still have its section's type (the item master may have changed since the save).
    await assertProductionReferences(t, entry);
    await assertProductionLines(t, sectionsOf(lines));
    await assertProductionBins(t, { ...entry, ...sectionsOf(lines) });

    await postStock(t, {
      documentType: 'dailyProduction',
      documentId: id,
      postingDate: entry.documentDate,
      userId: ctx.scope.userId,
      lines: productionStockLines(entry, lines),
    });

    const number = await nextDocumentNumber(t, 'dailyProduction', entry.documentDate);
    await markProductionPosted(t, id, number, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: 'production.dailyProduction.post',
      entityType: ENTITY,
      entityId: id,
      changes: { number: { to: number }, status: { from: 'DRAFT', to: 'POSTED' } },
    });
    return loadEntry(t, id);
  });
}

/** Cancels a posted entry: its stock is reversed (blocked if that would go negative). */
export function cancelProductionEntry(ctx: ServiceContext, id: string): Promise<DailyProduction> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const entry = await lockedEntry(t, id);
    assertCancellable(entry.status, LABEL);
    await reverseStock(t, {
      documentType: 'dailyProduction',
      documentId: id,
      userId: ctx.scope.userId,
    });
    await markProductionCancelled(t, id, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: 'production.dailyProduction.cancel',
      entityType: ENTITY,
      entityId: id,
      changes: { number: entry.number, status: { from: 'POSTED', to: 'CANCELLED' } },
    });
    return loadEntry(t, id);
  });
}

/** Every entry of the current filters (all pages) with its finished goods, audited as one export. */
export function exportProductionEntries(
  ctx: ServiceContext,
  query: ProductionExportQuery,
): Promise<ProductionListRow[]> {
  assertDateRange(query);
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const rows = await finishedGoodsOf(t, await allProductionEntries(t, query));
    await writeAudit(t.tx, ctx.scope, {
      action: 'production.dailyProduction.export',
      entityType: ENTITY,
      changes: {
        filters: {
          q: query.q ?? null,
          status: query.status ?? null,
          itemId: query.itemId ?? null,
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
