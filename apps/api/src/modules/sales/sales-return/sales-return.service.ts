/**
 * Sales return service: draft CRUD, post (SRT number + stock IN) and cancel (stock back OUT).
 * Rules: `sales-return.rules.ts`. Life cycle (`core/documents.ts`):
 *
 *   DRAFT     — create, edit (full input), delete; no number, no stock
 *   POSTED    — number `SRT-MMYY-NNNN` from the document date; stock IN into the challan's
 *               warehouse via the core stock engine; challan lines' `returned_qty` up
 *   CANCELLED — from POSTED only: `reverseStock` (stock OUT again, refused by the engine when that
 *               would make stock negative), `returned_qty` down
 *
 * Every action runs in ONE tenant transaction with its audit row, so the document, its ledger
 * rows and the challan quantities commit or roll back together. The return row is locked first,
 * then the challan (`FOR SHARE`), then the challan lines (`FOR UPDATE`), then stock.
 */
import type { SalesReturn } from '@erp/shared';
import { changedFields, createdFields, writeAudit } from '../../../core/audit/audit.js';
import { AppError } from '../../../core/http/app-error.js';
import type { ListPage } from '../../../core/list/list-page.js';
import { nextDocumentNumber } from '../../../core/numbering/numbering.service.js';
import { toBinRef } from '../../../core/stock/bin-rules.js';
import { postStock, reverseStock } from '../../../core/stock/stock.service.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import {
  isoOrNull,
  requireDraftToChange,
  requireDraftToPost,
  requirePostedToCancel,
} from '../../documents/document-state.js';
import { lineQuantities, lineUnitValuesOf } from '../../documents/line-units.js';
import { addReturnedQty } from './sales-return-references.repo.js';
import {
  allSalesReturns,
  deleteSalesReturn,
  findSalesReturn,
  insertSalesReturn,
  listSalesReturns,
  markSalesReturnCancelled,
  markSalesReturnPosted,
  replaceSalesReturnLines,
  findSalesReturnLines,
  updateSalesReturn,
  type SalesReturnExportQuery,
  type SalesReturnHeaderValues,
  type SalesReturnLineRow,
  type SalesReturnLineValues,
  type SalesReturnListQuery,
  type SalesReturnRow,
} from './sales-return.repo.js';
import {
  assertSalesReturnPostable,
  lockForSalesReturnCancel,
  prepareSalesReturn,
  qtyByDeliveryChallanLine,
  type SalesReturnData,
} from './sales-return.rules.js';

const ENTITY = 'salesReturn';
const LABEL = 'sales return';
const NOT_FOUND = 'This sales return was not found. It may have been deleted.';

export type SalesReturnListRow = Omit<SalesReturn, 'lines'>;

// ---------------------------------------------------------------------------------------------
// Mapping

function toSalesReturnRow(row: SalesReturnRow): SalesReturnListRow {
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    documentDate: row.documentDate,
    notes: row.notes,
    customer: {
      id: row.customerId,
      code: row.customerCode,
      name: row.customerName,
      stateCode: row.customerStateCode,
    },
    // Only a posted challan can be chosen, and a posted document keeps its number.
    deliveryChallan: { id: row.deliveryChallanId, number: row.deliveryChallanNumber ?? '' },
    warehouse: { id: row.warehouseId, code: row.warehouseCode, name: row.warehouseName },
    reason: row.reason,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    postedAt: isoOrNull(row.postedAt),
    cancelledAt: isoOrNull(row.cancelledAt),
  };
}

function toSalesReturn(row: SalesReturnRow, lines: readonly SalesReturnLineRow[]): SalesReturn {
  return {
    ...toSalesReturnRow(row),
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
      deliveryChallanLineId: line.deliveryChallanLineId,
    })),
  };
}

// ---------------------------------------------------------------------------------------------
// Helpers

interface LoadedReturn {
  row: SalesReturnRow;
  lines: SalesReturnLineRow[];
}

async function load(t: TenantTx, id: string, forUpdate = false): Promise<LoadedReturn | null> {
  const row = await findSalesReturn(t, id, { forUpdate });
  if (!row) return null;
  return { row, lines: await findSalesReturnLines(t, id) };
}

async function locked(t: TenantTx, id: string): Promise<LoadedReturn> {
  const loaded = await load(t, id, true);
  if (!loaded) throw new AppError('not_found', NOT_FOUND);
  return loaded;
}

async function reread(t: TenantTx, id: string): Promise<SalesReturn> {
  const loaded = await load(t, id);
  if (!loaded) throw new Error(`Sales return ${id} vanished inside its own transaction`);
  return toSalesReturn(loaded.row, loaded.lines);
}

function headerOf(row: SalesReturnRow): SalesReturnHeaderValues {
  return {
    deliveryChallanId: row.deliveryChallanId,
    customerId: row.customerId,
    warehouseId: row.warehouseId,
    documentDate: row.documentDate,
    reason: row.reason,
    notes: row.notes,
  };
}

function lineValuesOf(line: SalesReturnLineValues): SalesReturnLineValues {
  return {
    deliveryChallanLineId: line.deliveryChallanLineId,
    itemId: line.itemId,
    binId: line.binId,
    ...lineUnitValuesOf(line),
  };
}

// ---------------------------------------------------------------------------------------------
// Reads

export function listSalesReturnPage(
  ctx: ServiceContext,
  query: SalesReturnListQuery,
): Promise<ListPage<SalesReturnListRow>> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const page = await listSalesReturns(t, query);
    return { ...page, items: page.items.map(toSalesReturnRow) };
  });
}

export async function getSalesReturn(ctx: ServiceContext, id: string): Promise<SalesReturn> {
  const loaded = await withTenant(ctx.db, ctx.scope.companyId, (t) => load(t, id));
  if (!loaded) throw new AppError('not_found', NOT_FOUND);
  return toSalesReturn(loaded.row, loaded.lines);
}

/** Every return of the current filters (all pages), audited as one export. */
export function exportSalesReturns(
  ctx: ServiceContext,
  query: SalesReturnExportQuery,
): Promise<SalesReturnRow[]> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const rows = await allSalesReturns(t, query);
    await writeAudit(t.tx, ctx.scope, {
      action: 'sales.return.export',
      entityType: ENTITY,
      changes: {
        filters: {
          q: query.q ?? null,
          status: query.status ?? null,
          customerId: query.customerId ?? null,
          deliveryChallanId: query.deliveryChallanId ?? null,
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

export function createSalesReturn(
  ctx: ServiceContext,
  input: SalesReturnData,
): Promise<SalesReturn> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const prepared = await prepareSalesReturn(t, input);
    const id = await insertSalesReturn(t, prepared.header, ctx.scope.userId);
    await replaceSalesReturnLines(t, id, prepared.lines);
    await writeAudit(t.tx, ctx.scope, {
      action: 'sales.return.create',
      entityType: ENTITY,
      entityId: id,
      changes: createdFields({ ...prepared.header, status: 'DRAFT', lines: prepared.lines }),
    });
    return reread(t, id);
  });
}

export function updateSalesReturnDraft(
  ctx: ServiceContext,
  id: string,
  input: SalesReturnData,
): Promise<SalesReturn> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await locked(t, id);
    requireDraftToChange(before.row.status, LABEL, 'edit');
    const prepared = await prepareSalesReturn(t, input, before.lines);
    const changes: Record<string, unknown> = {
      ...(changedFields(headerOf(before.row), prepared.header) ?? {}),
    };
    const beforeLines = before.lines.map(lineValuesOf);
    const afterLines = prepared.lines.map(lineValuesOf);
    if (JSON.stringify(beforeLines) !== JSON.stringify(afterLines)) {
      changes.lines = { from: beforeLines, to: afterLines };
    }
    if (Object.keys(changes).length === 0) return toSalesReturn(before.row, before.lines);
    await updateSalesReturn(t, id, prepared.header, ctx.scope.userId);
    await replaceSalesReturnLines(t, id, prepared.lines);
    await writeAudit(t.tx, ctx.scope, {
      action: 'sales.return.update',
      entityType: ENTITY,
      entityId: id,
      changes,
    });
    return reread(t, id);
  });
}

export function deleteSalesReturnDraft(ctx: ServiceContext, id: string): Promise<void> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await locked(t, id);
    requireDraftToChange(before.row.status, LABEL, 'delete');
    await deleteSalesReturn(t, id);
    await writeAudit(t.tx, ctx.scope, {
      action: 'sales.return.delete',
      entityType: ENTITY,
      entityId: id,
      changes: {
        deliveryChallanId: { from: before.row.deliveryChallanId },
        lines: { from: before.lines.map(lineValuesOf) },
      },
    });
  });
}

// ---------------------------------------------------------------------------------------------
// Post and cancel

export function postSalesReturn(ctx: ServiceContext, id: string): Promise<SalesReturn> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const { row, lines } = await locked(t, id);
    requireDraftToPost(row.status, LABEL);
    await assertSalesReturnPostable(t, row.deliveryChallanId, lines);
    const number = await nextDocumentNumber(t, 'salesReturn', row.documentDate);
    await postStock(t, {
      documentType: 'salesReturn',
      documentId: id,
      postingDate: row.documentDate,
      userId: ctx.scope.userId,
      lines: lines.map((line) => ({
        itemId: line.itemId,
        warehouseId: row.warehouseId,
        binId: line.binId,
        qty: line.qty,
        direction: 'IN' as const,
        lineId: line.id,
        path: `lines.${String(line.lineNo - 1)}`,
      })),
    });
    await addReturnedQty(t, qtyByDeliveryChallanLine(lines, 1));
    await markSalesReturnPosted(t, id, number, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: 'sales.return.post',
      entityType: ENTITY,
      entityId: id,
      changes: { status: { from: 'DRAFT', to: 'POSTED' }, number: { to: number } },
    });
    return reread(t, id);
  });
}

export function cancelSalesReturn(ctx: ServiceContext, id: string): Promise<SalesReturn> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const { row, lines } = await locked(t, id);
    requirePostedToCancel(row.status, LABEL);
    // Same lock order as a post, before the returned quantity moves back.
    await lockForSalesReturnCancel(t, row.deliveryChallanId, lines);
    // The goods taken back go out again; the engine refuses if they were used meanwhile.
    await reverseStock(t, {
      documentType: 'salesReturn',
      documentId: id,
      userId: ctx.scope.userId,
    });
    await addReturnedQty(t, qtyByDeliveryChallanLine(lines, -1));
    await markSalesReturnCancelled(t, id, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: 'sales.return.cancel',
      entityType: ENTITY,
      entityId: id,
      changes: { status: { from: 'POSTED', to: 'CANCELLED' }, number: { from: row.number } },
    });
    return reread(t, id);
  });
}
