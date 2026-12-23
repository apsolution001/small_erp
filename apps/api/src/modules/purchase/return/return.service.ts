/**
 * Purchase return service: draft CRUD, post (PRT number + stock OUT) and cancel (stock back IN).
 * Rules: `return.rules.ts`. Life cycle (`core/documents.ts`):
 *
 *   DRAFT  — create, edit (full input), delete; no number, no stock
 *   POSTED — number `PRT-MMYY-NNNN` from the document date; stock OUT of the GRN's warehouse via
 *            the core stock engine (negative stock blocked there); GRN lines' `returned_qty` up
 *            (posting not required, `settings/company/purchase-posting.repo.ts` read inside the
 *            transaction: a create, or a save of a draft even unchanged, posts it at once, with
 *            ONE audit row; a refused post saves nothing)
 *   CANCELLED — from POSTED only: `reverseStock` (stock IN), `returned_qty` down
 *
 * Every action runs in ONE tenant transaction with its audit row, so the document, its ledger
 * rows and the GRN quantities commit or roll back together. The return row is locked first.
 */
import type { PurchaseReturn } from '@erp/shared';
import { changedFields, createdFields, writeAudit } from '../../../core/audit/audit.js';
import { AppError } from '../../../core/http/app-error.js';
import type { ListPage } from '../../../core/list/list-page.js';
import { nextDocumentNumber } from '../../../core/numbering/numbering.service.js';
import { toBinRef } from '../../../core/stock/bin-rules.js';
import { postStock, reverseStock } from '../../../core/stock/stock.service.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { findPurchasePosting } from '../../settings/company/purchase-posting.repo.js';
import { lineQuantities, lineUnitValuesOf } from '../../documents/line-units.js';
import { addReturnedQty, goodsReceiptLinesForReturn } from './return-references.repo.js';
import {
  allReturns,
  deleteReturn,
  findReturn,
  insertReturn,
  listReturns,
  markReturnCancelled,
  markReturnPosted,
  replaceReturnLines,
  returnLines,
  updateReturn,
  type ReturnExportQuery,
  type ReturnHeaderValues,
  type ReturnLineRow,
  type ReturnLineValues,
  type ReturnListQuery,
  type ReturnRow,
} from './return.repo.js';
import {
  assertReturnPostable,
  prepareReturn,
  qtyByGoodsReceiptLine,
  type ReturnData,
} from './return.rules.js';

const ENTITY = 'purchaseReturn';
const NOT_FOUND = 'This purchase return was not found. It may have been deleted.';

export type PurchaseReturnRow = Omit<PurchaseReturn, 'lines'>;

// ---------------------------------------------------------------------------------------------
// Mapping

function toReturnRow(row: ReturnRow): PurchaseReturnRow {
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    documentDate: row.documentDate,
    notes: row.notes,
    supplier: {
      id: row.supplierId,
      code: row.supplierCode,
      name: row.supplierName,
      stateCode: row.supplierStateCode,
    },
    // Only a posted GRN can be chosen, and a posted document keeps its number.
    goodsReceipt: { id: row.goodsReceiptId, number: row.goodsReceiptNumber ?? '' },
    warehouse: { id: row.warehouseId, code: row.warehouseCode, name: row.warehouseName },
    reason: row.reason,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    postedAt: row.postedAt?.toISOString() ?? null,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
  };
}

function toReturn(row: ReturnRow, lines: readonly ReturnLineRow[]): PurchaseReturn {
  return {
    ...toReturnRow(row),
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
      ...lineQuantities(line),
      goodsReceiptLineId: line.goodsReceiptLineId,
    })),
  };
}

// ---------------------------------------------------------------------------------------------
// Helpers

interface LoadedReturn {
  row: ReturnRow;
  lines: ReturnLineRow[];
}

async function load(t: TenantTx, id: string, forUpdate = false): Promise<LoadedReturn | null> {
  const row = await findReturn(t, id, { forUpdate });
  if (!row) return null;
  return { row, lines: await returnLines(t, id) };
}

async function locked(t: TenantTx, id: string): Promise<LoadedReturn> {
  const loaded = await load(t, id, true);
  if (!loaded) throw new AppError('not_found', NOT_FOUND);
  return loaded;
}

async function reread(t: TenantTx, id: string): Promise<PurchaseReturn> {
  const loaded = await load(t, id);
  if (!loaded) throw new Error(`Purchase return ${id} vanished inside its own transaction`);
  return toReturn(loaded.row, loaded.lines);
}

const STATUS_WORD = { DRAFT: 'a draft', POSTED: 'posted', CANCELLED: 'cancelled' } as const;

function assertDraft(row: ReturnRow): void {
  if (row.status !== 'DRAFT') {
    throw new AppError(
      'not_allowed',
      `This return is ${STATUS_WORD[row.status]}. Only a draft can be changed or deleted.`,
    );
  }
}

function headerOf(row: ReturnRow): ReturnHeaderValues {
  return {
    goodsReceiptId: row.goodsReceiptId,
    supplierId: row.supplierId,
    warehouseId: row.warehouseId,
    documentDate: row.documentDate,
    reason: row.reason,
    notes: row.notes,
  };
}

function lineValuesOf(line: ReturnLineValues): ReturnLineValues {
  return {
    goodsReceiptLineId: line.goodsReceiptLineId,
    itemId: line.itemId,
    binId: line.binId,
    ...lineUnitValuesOf(line),
  };
}

/** Posting not required: the save itself posts the return. */
async function savePosts(t: TenantTx): Promise<boolean> {
  return !(await findPurchasePosting(t)).purchaseReturnPostingRequired;
}

/**
 * DRAFT → POSTED: checks the return as it is stored, under locks, numbers it, takes the stock OUT
 * and raises the GRN lines' returned qty. Returns the audit changes, for the caller's own audit row
 * (`from` is absent when the return is created as POSTED).
 */
async function postLoaded(t: TenantTx, ctx: ServiceContext, loaded: LoadedReturn, from?: string) {
  const { row, lines } = loaded;
  await assertReturnPostable(t, row.goodsReceiptId, lines);
  const number = await nextDocumentNumber(t, 'purchaseReturn', row.documentDate);
  await postStock(t, {
    documentType: 'purchaseReturn',
    documentId: row.id,
    postingDate: row.documentDate,
    userId: ctx.scope.userId,
    lines: lines.map((line) => ({
      itemId: line.itemId,
      warehouseId: row.warehouseId,
      binId: line.binId,
      qty: line.qty,
      direction: 'OUT' as const,
      lineId: line.id,
      path: `lines.${String(line.lineNo - 1)}`,
    })),
  });
  await addReturnedQty(t, qtyByGoodsReceiptLine(lines, 1));
  await markReturnPosted(t, row.id, number, ctx.scope.userId);
  return {
    status: from === undefined ? { to: 'POSTED' } : { from, to: 'POSTED' },
    number: { to: number },
  };
}

// ---------------------------------------------------------------------------------------------
// Reads

export function listReturnPage(
  ctx: ServiceContext,
  query: ReturnListQuery,
): Promise<ListPage<PurchaseReturnRow>> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const page = await listReturns(t, query);
    return { ...page, items: page.items.map(toReturnRow) };
  });
}

export async function getReturn(ctx: ServiceContext, id: string): Promise<PurchaseReturn> {
  const loaded = await withTenant(ctx.db, ctx.scope.companyId, (t) => load(t, id));
  if (!loaded) throw new AppError('not_found', NOT_FOUND);
  return toReturn(loaded.row, loaded.lines);
}

/** Every return of the current filters (all pages), audited as one export. */
export function exportReturns(ctx: ServiceContext, query: ReturnExportQuery): Promise<ReturnRow[]> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const rows = await allReturns(t, query);
    await writeAudit(t.tx, ctx.scope, {
      action: 'purchase.return.export',
      entityType: ENTITY,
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

// ---------------------------------------------------------------------------------------------
// Draft writes

export function createReturn(ctx: ServiceContext, input: ReturnData): Promise<PurchaseReturn> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const posts = await savePosts(t);
    const prepared = await prepareReturn(t, input, [], { posts });
    const id = await insertReturn(t, prepared.header, ctx.scope.userId);
    await replaceReturnLines(t, id, prepared.lines);
    const posted = posts ? await postLoaded(t, ctx, await locked(t, id)) : {};
    await writeAudit(t.tx, ctx.scope, {
      action: 'purchase.return.create',
      entityType: ENTITY,
      entityId: id,
      changes: {
        ...createdFields({ ...prepared.header, status: 'DRAFT', lines: prepared.lines }),
        ...posted,
      },
    });
    return reread(t, id);
  });
}

export function updateReturnDraft(
  ctx: ServiceContext,
  id: string,
  input: ReturnData,
): Promise<PurchaseReturn> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await locked(t, id);
    assertDraft(before.row);
    const posts = await savePosts(t);
    const prepared = await prepareReturn(t, input, before.lines, { posts });
    const changes: Record<string, unknown> = {
      ...(changedFields(headerOf(before.row), prepared.header) ?? {}),
    };
    const beforeLines = before.lines.map(lineValuesOf);
    const afterLines = prepared.lines.map(lineValuesOf);
    if (JSON.stringify(beforeLines) !== JSON.stringify(afterLines)) {
      changes.lines = { from: beforeLines, to: afterLines };
    }
    const changed = Object.keys(changes).length > 0;
    if (!changed && !posts) return toReturn(before.row, before.lines);
    if (changed) {
      await updateReturn(t, id, prepared.header, ctx.scope.userId);
      await replaceReturnLines(t, id, prepared.lines);
    }
    const posted = posts ? await postLoaded(t, ctx, await locked(t, id), before.row.status) : {};
    await writeAudit(t.tx, ctx.scope, {
      action: changed ? 'purchase.return.update' : 'purchase.return.post',
      entityType: ENTITY,
      entityId: id,
      changes: { ...changes, ...posted },
    });
    return reread(t, id);
  });
}

export function deleteReturnDraft(ctx: ServiceContext, id: string): Promise<void> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await locked(t, id);
    assertDraft(before.row);
    await deleteReturn(t, id);
    await writeAudit(t.tx, ctx.scope, {
      action: 'purchase.return.delete',
      entityType: ENTITY,
      entityId: id,
      changes: {
        goodsReceiptId: { from: before.row.goodsReceiptId },
        lines: { from: before.lines.map(lineValuesOf) },
      },
    });
  });
}

// ---------------------------------------------------------------------------------------------
// Post and cancel

export function postReturn(ctx: ServiceContext, id: string): Promise<PurchaseReturn> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const loaded = await locked(t, id);
    const { status } = loaded.row;
    if (status !== 'DRAFT') {
      throw new AppError('not_allowed', `This return is already ${STATUS_WORD[status]}.`);
    }
    const changes = await postLoaded(t, ctx, loaded, status);
    await writeAudit(t.tx, ctx.scope, {
      action: 'purchase.return.post',
      entityType: ENTITY,
      entityId: id,
      changes,
    });
    return reread(t, id);
  });
}

export function cancelReturn(ctx: ServiceContext, id: string): Promise<PurchaseReturn> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const { row, lines } = await locked(t, id);
    if (row.status === 'DRAFT') {
      throw new AppError('not_allowed', 'This return is a draft. Delete it instead of cancelling.');
    }
    if (row.status === 'CANCELLED') {
      throw new AppError('not_allowed', 'This return is already cancelled.');
    }
    // Lock the GRN lines (same order as a post) before moving their returned quantity back.
    await goodsReceiptLinesForReturn(
      t,
      row.goodsReceiptId,
      [...new Set(lines.map((line) => line.goodsReceiptLineId))],
      { lock: true },
    );
    await reverseStock(t, {
      documentType: 'purchaseReturn',
      documentId: id,
      userId: ctx.scope.userId,
    });
    await addReturnedQty(t, qtyByGoodsReceiptLine(lines, -1));
    await markReturnCancelled(t, id, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: 'purchase.return.cancel',
      entityType: ENTITY,
      entityId: id,
      changes: { status: { from: 'POSTED', to: 'CANCELLED' }, number: { from: row.number } },
    });
    return reread(t, id);
  });
}
