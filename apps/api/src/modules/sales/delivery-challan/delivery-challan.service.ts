/**
 * Delivery challan business rules (contract `sales/delivery-challan.ts`, life cycle
 * `core/documents.ts`, stock `stock-movement` skill). The sales twin of the GRN, in reverse:
 * - every call runs in ONE tenant transaction (`withTenant`) with its audit row;
 * - DRAFT: created, edited (full input) and deleted freely; no number, no stock;
 * - POST: the SO's delivered qty (under lock, `deliverOnSalesOrder`), number `PPP-MMYY-NNNN`
 *   (`deliveryChallan`) from the document date, and stock OUT of the challan's warehouse through
 *   the core stock service, all in the same transaction. Negative stock is blocked
 *   (`insufficient_stock`, 422): everything rolls back, so no number is used up;
 * - CANCEL: refused while a non-cancelled sales invoice or sales return refers to the challan
 *   (the challan row is locked `FOR UPDATE` first; those documents lock it `FOR SHARE`, see
 *   `sales-common/delivery-challan-reference.ts`); then the SO's delivered qty is lowered and the
 *   stock comes back in;
 * - customer, warehouse and items must be ACTIVE records of the company when newly chosen;
 * - against an SO: `delivery-challan.rules.ts` on save, `deliverOnSalesOrder` again on post.
 *
 * Lock order (no deadlocks): challan row → SO row → SO lines → numbering series → stock.
 */
import {
  DOCUMENT_STATUSES,
  documentStatusSchema,
  type deliveryChallanInputSchema,
  type DeliveryChallan,
} from '@erp/shared';
import type { z } from 'zod';
import {
  changedFields,
  createdFields,
  writeAudit,
  type AuditEvent,
} from '../../../core/audit/audit.js';
import { AppError } from '../../../core/http/app-error.js';
import type { ListPage } from '../../../core/list/list-page.js';
import { nextDocumentNumber } from '../../../core/numbering/numbering.service.js';
import { milliToNumeric, numericToMilli } from '../../../core/stock/quantity.js';
import { assertStockBins, lineBinChecks, toBinRef } from '../../../core/stock/bin-rules.js';
import { postStock, reverseStock } from '../../../core/stock/stock.service.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { pgErrorOf, PG_CODES } from '../../../db/pg-errors.js';
import { salesOrderLines } from '../../../db/schema/index.js';
import { findWarehouseReference } from '../../masters/warehouse/warehouse.repo.js';
import {
  documentLineIssues,
  referenceIssues,
  throwIssues,
  unitOf,
  withoutRefusedQuantities,
} from '../../documents/document-lines.js';
import {
  lineQuantities,
  lineUnitAudit,
  lineUnitRef,
  type SavedUnitLine,
} from '../../documents/line-units.js';
import { loadSourceUnits } from '../../documents/line-units.repo.js';
import { customerCheck, findCustomerParty } from '../../documents/document-parties.js';
import {
  isoOrNull,
  requireDraftToChange,
  requireDraftToPost,
  requirePostedToCancel,
} from '../../documents/document-state.js';
import {
  deliverOnSalesOrder,
  undeliverOnSalesOrder,
  type ChallanDeliveryLine,
  type SalesOrderStatusChange,
} from '../sales-common/sales-order-delivery.js';
import {
  allDeliveryChallans,
  deleteDeliveryChallanRow,
  findDeliveryChallan,
  findDeliveryChallanLines,
  findDeliveryChallanReferrer,
  insertDeliveryChallan,
  listDeliveryChallans,
  markDeliveryChallanCancelled,
  markDeliveryChallanPosted,
  replaceDeliveryChallanLines,
  updateDeliveryChallanHeader,
  type DeliveryChallanExportQuery,
  type DeliveryChallanHeaderRow,
  type DeliveryChallanHeaderValues,
  type DeliveryChallanLineRow,
  type DeliveryChallanLineValues,
  type DeliveryChallanListQuery,
  type DeliveryChallanReferrer,
} from './delivery-challan.repo.js';
import { salesOrderIssues } from './delivery-challan.rules.js';

const ENTITY = 'deliveryChallan';
const LABEL = 'delivery challan';
const NOT_FOUND = 'This delivery challan was not found. It may have been deleted.';

export type DeliveryChallanValues = z.output<typeof deliveryChallanInputSchema>;
export type DeliveryChallanRow = Omit<DeliveryChallan, 'lines'>;
export interface DeliveryChallanReturnable {
  deliveryChallan: DeliveryChallanRow;
  lines: ({ deliveryChallanLineId: string; returnableQty: string } & Pick<
    DeliveryChallan['lines'][number],
    'item' | 'bin' | 'enteredUom' | 'uomFactor'
  >)[];
}

// ---------- mapping ----------

export function deliveryChallanStatusLabel(status: string): string {
  const parsed = documentStatusSchema.safeParse(status);
  return parsed.success ? DOCUMENT_STATUSES[parsed.data] : status;
}

export function toDeliveryChallanRow(row: DeliveryChallanHeaderRow): DeliveryChallanRow {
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
    customer: {
      id: row.customerId,
      code: row.customerCode,
      name: row.customerName,
      stateCode: row.customerStateCode,
    },
    // A challan can only be saved against a confirmed SO, so the SO always has its number.
    salesOrder:
      row.salesOrderId === null
        ? null
        : { id: row.salesOrderId, number: row.salesOrderNumber ?? '' },
    warehouse: { id: row.warehouseId, code: row.warehouseCode, name: row.warehouseName },
    vehicleNo: row.vehicleNo,
    transporter: row.transporter,
  };
}

function itemRefOf(line: DeliveryChallanLineRow) {
  return {
    id: line.itemId,
    code: line.itemCode,
    name: line.itemName,
    uomCode: line.uomCode,
    uomDecimals: line.uomDecimals,
  };
}

export function toDeliveryChallan(
  row: DeliveryChallanHeaderRow,
  lines: readonly DeliveryChallanLineRow[],
): DeliveryChallan {
  return {
    ...toDeliveryChallanRow(row),
    lines: lines.map((line) => ({
      id: line.id,
      lineNo: line.lineNo,
      item: itemRefOf(line),
      bin: toBinRef(line),
      ...lineQuantities(line),
      returnedQty: line.returnedQty,
      salesOrderLineId: line.salesOrderLineId,
    })),
  };
}

// ---------- helpers ----------

async function existing(t: TenantTx, id: string): Promise<DeliveryChallanHeaderRow> {
  const row = await findDeliveryChallan(t, id, { forUpdate: true });
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return row;
}

async function reload(t: TenantTx, id: string): Promise<DeliveryChallan> {
  const row = await findDeliveryChallan(t, id);
  if (!row) throw new Error(`Delivery challan ${id} vanished inside its own transaction`);
  return toDeliveryChallan(row, await findDeliveryChallanLines(t, id));
}

function lineAudit(line: DeliveryChallanLineValues): string {
  const order = line.salesOrderLineId === null ? '' : ` (SO line ${line.salesOrderLineId})`;
  const bin = line.binId === null ? '' : ` @${line.binId}`;
  return `${line.itemId} ${lineUnitAudit(line)}${bin}${order}`;
}

function auditSnapshot(
  header: DeliveryChallanHeaderValues,
  lines: readonly DeliveryChallanLineValues[],
) {
  return { ...header, lines: lines.map(lineAudit) };
}

function headerValuesOf(row: DeliveryChallanHeaderRow): DeliveryChallanHeaderValues {
  return {
    customerId: row.customerId,
    salesOrderId: row.salesOrderId,
    documentDate: row.documentDate,
    warehouseId: row.warehouseId,
    vehicleNo: row.vehicleNo,
    transporter: row.transporter,
    notes: row.notes,
  };
}

function savedSnapshot(row: DeliveryChallanHeaderRow, lines: readonly DeliveryChallanLineRow[]) {
  return auditSnapshot(headerValuesOf(row), lines);
}

interface SavedDraft {
  id: string;
  customerId: string;
  warehouseId: string;
  lines: readonly (SavedUnitLine & { binId: string | null })[];
}

/** The lines to store (a box on the order line stays the same box here) and their field issues. */
async function checkLines(t: TenantTx, input: DeliveryChallanValues, saved: SavedDraft | null) {
  const checked = await documentLineIssues(
    t,
    input.lines.map((line) => ({ ...line, sourceLineId: line.salesOrderLineId })),
    {
      saved: saved?.lines,
      sources: await loadSourceUnits(
        t,
        salesOrderLines,
        input.lines.map((line) => line.salesOrderLineId),
      ),
    },
  );
  const lines = input.lines.map((line, index): DeliveryChallanLineValues => ({
    itemId: line.itemId,
    binId: line.binId,
    ...unitOf(checked.units, index),
    salesOrderLineId: line.salesOrderLineId,
  }));
  return { lines, issues: checked.issues };
}

/** Validates a draft save; ONE `validation_failed` lists every bad field. */
async function prepare(t: TenantTx, input: DeliveryChallanValues, saved: SavedDraft | null) {
  const customer = await findCustomerParty(t, input.customerId);
  const issues = await referenceIssues([
    customerCheck(customer, input.customerId, saved?.customerId),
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
  // Order rules only make sense against a valid customer.
  if (!issues.some((issue) => issue.path === 'customerId')) {
    const orderIssues = await salesOrderIssues(t, input, lines, saved?.id ?? null);
    issues.push(...withoutRefusedQuantities(orderIssues, lineIssues));
  }
  throwIssues(issues);
  const savedBinIds = saved?.lines.map((line) => line.binId);
  await assertStockBins(t, lineBinChecks(input.warehouseId, lines, savedBinIds));
  const header: DeliveryChallanHeaderValues = {
    customerId: input.customerId,
    salesOrderId: input.salesOrderId,
    documentDate: input.documentDate,
    warehouseId: input.warehouseId,
    vehicleNo: input.vehicleNo,
    transporter: input.transporter,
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
        'Another document refers to this delivery challan, so it cannot be changed or deleted.',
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

function deliveryLinesOf(lines: readonly DeliveryChallanLineRow[]): ChallanDeliveryLine[] {
  return lines.flatMap((line, index) =>
    line.salesOrderLineId === null
      ? []
      : [
          {
            path: `lines.${String(index)}`,
            salesOrderLineId: line.salesOrderLineId,
            itemId: line.itemId,
            itemCode: line.itemCode,
            itemName: line.itemName,
            uomCode: line.uomCode,
            qty: line.qty,
          },
        ],
  );
}

function orderAudit(change: SalesOrderStatusChange | null) {
  if (!change) return {};
  return {
    salesOrder: {
      id: change.id,
      number: change.number,
      status: { from: change.from, to: change.to },
    },
  };
}

// ---------- reads ----------

export async function listDeliveryChallanPage(
  ctx: ServiceContext,
  query: DeliveryChallanListQuery,
): Promise<ListPage<DeliveryChallanRow>> {
  const page = await withTenant(ctx.db, ctx.scope.companyId, (t) => listDeliveryChallans(t, query));
  return { ...page, items: page.items.map(toDeliveryChallanRow) };
}

export function getDeliveryChallan(ctx: ServiceContext, id: string): Promise<DeliveryChallan> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const row = await findDeliveryChallan(t, id);
    if (!row) throw new AppError('not_found', NOT_FOUND);
    return toDeliveryChallan(row, await findDeliveryChallanLines(t, id));
  });
}

/**
 * Lines that can still be returned (qty − returned), for a new sales return. Only a POSTED
 * challan can be returned against; any other status answers with no lines.
 */
export function getDeliveryChallanReturnable(
  ctx: ServiceContext,
  id: string,
): Promise<DeliveryChallanReturnable> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const row = await findDeliveryChallan(t, id);
    if (!row) throw new AppError('not_found', NOT_FOUND);
    const lines = row.status === 'POSTED' ? await findDeliveryChallanLines(t, id) : [];
    return {
      deliveryChallan: toDeliveryChallanRow(row),
      lines: lines.flatMap((line) => {
        const returnable = numericToMilli(line.qty) - numericToMilli(line.returnedQty);
        return returnable > 0n
          ? [
              {
                deliveryChallanLineId: line.id,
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

export function createDeliveryChallan(
  ctx: ServiceContext,
  input: DeliveryChallanValues,
): Promise<DeliveryChallan> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const prepared = await prepare(t, input, null);
    const id = await insertDeliveryChallan(t, prepared.header, ctx.scope.userId);
    await replaceDeliveryChallanLines(t, id, prepared.lines);
    await audit(t, ctx, {
      action: 'sales.deliveryChallan.create',
      entityId: id,
      changes: createdFields(auditSnapshot(prepared.header, prepared.lines)),
    });
    return reload(t, id);
  });
}

export function updateDeliveryChallan(
  ctx: ServiceContext,
  id: string,
  input: DeliveryChallanValues,
): Promise<DeliveryChallan> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    requireDraftToChange(before.status, LABEL, 'edit');
    const beforeLines = await findDeliveryChallanLines(t, id);
    const prepared = await prepare(t, input, {
      id,
      customerId: before.customerId,
      warehouseId: before.warehouseId,
      lines: beforeLines.map((line) => ({ ...line, sourceLineId: line.salesOrderLineId })),
    });
    const changes = changedFields(
      savedSnapshot(before, beforeLines),
      auditSnapshot(prepared.header, prepared.lines),
    );
    if (!changes) return toDeliveryChallan(before, beforeLines);
    await updateDeliveryChallanHeader(t, id, prepared.header, ctx.scope.userId);
    await removingDraft(() => replaceDeliveryChallanLines(t, id, prepared.lines));
    await audit(t, ctx, { action: 'sales.deliveryChallan.update', entityId: id, changes });
    return reload(t, id);
  });
}

export function deleteDeliveryChallan(ctx: ServiceContext, id: string): Promise<void> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    requireDraftToChange(before.status, LABEL, 'delete');
    const lines = await findDeliveryChallanLines(t, id);
    await removingDraft(() => deleteDeliveryChallanRow(t, id));
    await audit(t, ctx, {
      action: 'sales.deliveryChallan.delete',
      entityId: id,
      changes: { deleted: savedSnapshot(before, lines) },
    });
  });
}

// ---------- post / cancel ----------

export function postDeliveryChallan(ctx: ServiceContext, id: string): Promise<DeliveryChallan> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    requireDraftToPost(before.status, LABEL);
    const lines = await findDeliveryChallanLines(t, id);
    if (before.salesOrderId === null && lines.some((l) => l.salesOrderLineId !== null)) {
      throw new Error(`Delivery challan ${id} has order lines but no sales order`);
    }

    const orderChange =
      before.salesOrderId === null
        ? null
        : await deliverOnSalesOrder(t, {
            salesOrderId: before.salesOrderId,
            customerId: before.customerId,
            lines: deliveryLinesOf(lines),
            userId: ctx.scope.userId,
          });
    const number = await nextDocumentNumber(t, 'deliveryChallan', before.documentDate);
    await postStock(t, {
      documentType: 'deliveryChallan',
      documentId: id,
      postingDate: before.documentDate,
      userId: ctx.scope.userId,
      lines: lines.map((line, index) => ({
        itemId: line.itemId,
        warehouseId: before.warehouseId,
        binId: line.binId,
        qty: line.qty,
        direction: 'OUT',
        lineId: line.id,
        path: `lines.${String(index)}`,
      })),
    });
    await markDeliveryChallanPosted(t, id, number, ctx.scope.userId);
    await audit(t, ctx, {
      action: 'sales.deliveryChallan.post',
      entityId: id,
      changes: {
        number: { to: number },
        status: { from: before.status, to: 'POSTED' },
        ...orderAudit(orderChange),
      },
    });
    return reload(t, id);
  });
}

function referrerMessage(referrer: DeliveryChallanReferrer): string {
  const what = referrer.kind === 'salesReturn' ? 'sales return' : 'sales invoice';
  if (referrer.number === null) {
    return `A draft ${what} refers to this delivery challan, so it can't be cancelled. Delete that draft first.`;
  }
  const title = referrer.kind === 'salesReturn' ? 'Sales return' : 'Sales invoice';
  return `${title} ${referrer.number} refers to this delivery challan, so it can't be cancelled. Cancel it first.`;
}

export function cancelDeliveryChallan(ctx: ServiceContext, id: string): Promise<DeliveryChallan> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    // FOR UPDATE first: an invoice / return saved at the same moment holds FOR SHARE on this row.
    const before = await existing(t, id);
    requirePostedToCancel(before.status, LABEL);
    const referrer = await findDeliveryChallanReferrer(t, id);
    if (referrer) {
      throw new AppError('not_allowed', referrerMessage(referrer), {
        referrer: referrer.kind,
        number: referrer.number,
      });
    }
    const lines = await findDeliveryChallanLines(t, id);
    const orderChange =
      before.salesOrderId === null
        ? null
        : await undeliverOnSalesOrder(t, {
            salesOrderId: before.salesOrderId,
            lines: deliveryLinesOf(lines),
            userId: ctx.scope.userId,
          });
    await reverseStock(t, {
      documentType: 'deliveryChallan',
      documentId: id,
      userId: ctx.scope.userId,
    });
    await markDeliveryChallanCancelled(t, id, ctx.scope.userId);
    await audit(t, ctx, {
      action: 'sales.deliveryChallan.cancel',
      entityId: id,
      changes: { status: { from: before.status, to: 'CANCELLED' }, ...orderAudit(orderChange) },
    });
    return reload(t, id);
  });
}

// ---------- export ----------

export function exportDeliveryChallans(
  ctx: ServiceContext,
  query: DeliveryChallanExportQuery,
): Promise<DeliveryChallanHeaderRow[]> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const rows = await allDeliveryChallans(t, query);
    await audit(t, ctx, {
      action: 'sales.deliveryChallan.export',
      changes: {
        filters: {
          q: query.q ?? null,
          status: query.status ?? null,
          customerId: query.customerId ?? null,
          salesOrderId: query.salesOrderId ?? null,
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
