/**
 * Sales order business rules (contract `sales/sales-order.ts`, life cycle `core/documents.ts`):
 * - every call runs in ONE tenant transaction (`withTenant`) with its audit row;
 * - DRAFT: created, edited (full input) and deleted freely; no number;
 * - POST: DRAFT → CONFIRMED, number `PPP-MMYY-NNNN` (`salesOrder`) from the document date; the
 *   linked quotation must still be SENT;
 * - posting not required (`settings/company/sales-posting.repo.ts`, read inside the transaction):
 *   creating an order, or saving an older draft (even unchanged), posts it in the same
 *   transaction, with ONE audit row holding the new number and status too. A CONFIRMED order may
 *   then be edited while no challan or invoice refers to it (`sales-order-editable.ts`), keeping
 *   its number, status and month;
 * - deliveries move CONFIRMED ↔ PARTLY_DELIVERED ↔ DELIVERED (`sales-common/sales-order-delivery.ts`,
 *   called by the delivery challan); this service never writes delivered quantities;
 * - CANCEL: CONFIRMED → CANCELLED, refused once anything was delivered (cancel the challans first);
 * - customer, payment term and items must be ACTIVE records of the company when newly chosen;
 *   the ones already on the draft stay allowed (active-reference rule);
 * - the optional quotation: a SENT quotation of the same customer without another order
 *   (`sales-order-quotation.ts`);
 * - line amounts and totals are computed HERE (`core/gst.ts`, split by the company's state and the
 *   customer's BILLING state); the client's amounts are never trusted;
 * - another company's id is simply "not found" (404).
 */
import {
  SALES_ORDER_STATUSES,
  type salesOrderInputSchema,
  salesOrderStatusSchema,
  taxModeFor,
  taxModeSchema,
  type SalesOrder,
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
import { quotationLines } from '../../../db/schema/index.js';
import { findPaymentTermReference } from '../../masters/payment-term/payment-term.repo.js';
import { findSalesPosting } from '../../settings/company/sales-posting.repo.js';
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
import { loadSourceUnits } from '../../documents/line-units.repo.js';
import {
  companyStateCode,
  customerCheck,
  findCustomerParty,
} from '../../documents/document-parties.js';
import {
  DRAFT,
  isoOrNull,
  postedDateIssues,
  requireDraftToChange,
  requireDraftToPost,
  requirePostedToCancel,
} from '../../documents/document-state.js';
import {
  DELIVERABLE_STATUSES,
  draftQtyByOrderLine,
  freeToDeliver,
} from '../sales-common/sales-order-delivery.js';
import { salesOrderEditRefusal } from './sales-order-editable.js';
import { quotationLinkIssues, requireQuotationOpenToPost } from './sales-order-quotation.js';
import {
  allSalesOrders,
  deleteSalesOrderRow,
  findSalesOrder,
  findSalesOrderLines,
  insertSalesOrder,
  listSalesOrders,
  markSalesOrderCancelled,
  markSalesOrderConfirmed,
  replaceSalesOrderLines,
  updateSalesOrderHeader,
  type SalesOrderExportQuery,
  type SalesOrderHeaderRow,
  type SalesOrderHeaderValues,
  type SalesOrderLineRow,
  type SalesOrderLineValues,
  type SalesOrderListQuery,
} from './sales-order.repo.js';

const ENTITY = 'salesOrder';
const LABEL = 'sales order';
const NOT_FOUND = 'This sales order was not found. It may have been deleted.';

export type SalesOrderValues = z.output<typeof salesOrderInputSchema>;
export type SalesOrderRow = Omit<SalesOrder, 'lines' | 'editable'>;
export interface SalesOrderPending {
  salesOrder: SalesOrderRow;
  lines: ({ salesOrderLineId: string } & Pick<
    SalesOrder['lines'][number],
    'item' | 'pendingQty' | 'enteredUom' | 'uomFactor' | 'rate' | 'discountPct' | 'gstRate'
  >)[];
}

// ---------- mapping ----------

export function salesOrderStatusLabel(status: string): string {
  const parsed = salesOrderStatusSchema.safeParse(status);
  return parsed.success ? SALES_ORDER_STATUSES[parsed.data] : status;
}

export function toSalesOrderRow(row: SalesOrderHeaderRow): SalesOrderRow {
  return {
    id: row.id,
    number: row.number,
    documentDate: row.documentDate,
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    postedAt: isoOrNull(row.postedAt),
    cancelledAt: isoOrNull(row.cancelledAt),
    status: salesOrderStatusSchema.parse(row.status),
    customer: {
      id: row.customerId,
      code: row.customerCode,
      name: row.customerName,
      stateCode: row.customerStateCode,
    },
    // Only a SENT quotation (which has a number) can be linked.
    quotation:
      row.quotationId === null ? null : { id: row.quotationId, number: row.quotationNumber ?? '' },
    customerPoNo: row.customerPoNo,
    customerPoDate: row.customerPoDate,
    expectedDeliveryDate: row.expectedDeliveryDate,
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

function itemRefOf(line: SalesOrderLineRow) {
  return {
    id: line.itemId,
    code: line.itemCode,
    name: line.itemName,
    uomCode: line.uomCode,
    uomDecimals: line.uomDecimals,
  };
}

function toSalesOrder(
  row: SalesOrderHeaderRow,
  lines: readonly SalesOrderLineRow[],
  editable: boolean,
  onDrafts: ReadonlyMap<string, bigint>,
): SalesOrder {
  return {
    ...toSalesOrderRow(row),
    editable,
    lines: lines.map((line) => ({
      id: line.id,
      lineNo: line.lineNo,
      item: itemRefOf(line),
      ...lineQuantities(line),
      deliveredQty: line.deliveredQty,
      onDraftQty: milliToNumeric(onDrafts.get(line.id) ?? 0n),
      pendingQty: milliToNumeric(freeToDeliver(line, onDrafts)),
      quotationLineId: line.quotationLineId,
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

async function existing(t: TenantTx, id: string): Promise<SalesOrderHeaderRow> {
  const row = await findSalesOrder(t, id, { forUpdate: true });
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return row;
}

async function postingRequired(t: TenantTx): Promise<boolean> {
  return (await findSalesPosting(t)).salesOrderPostingRequired;
}

/** The detail answer of a header: its lines and whether it may be edited. */
async function detail(t: TenantTx, row: SalesOrderHeaderRow): Promise<SalesOrder> {
  const refusal = await salesOrderEditRefusal(t, row, await postingRequired(t));
  return toSalesOrder(
    row,
    await findSalesOrderLines(t, row.id),
    refusal === null,
    await draftQtyByOrderLine(t, row.id, null),
  );
}

async function reload(t: TenantTx, id: string): Promise<SalesOrder> {
  const row = await findSalesOrder(t, id);
  if (!row) throw new Error(`Sales order ${id} vanished inside its own transaction`);
  return detail(t, row);
}

type AuditLine = PricedLineValues & { quotationLineId: string | null };

/** One line in a short text form; the quotation line is named when there is one. */
function lineAudit(line: AuditLine): string {
  const quoted = line.quotationLineId === null ? '' : ` (quotation line ${line.quotationLineId})`;
  return `${pricedLineAudit(line)}${quoted}`;
}

/** The fields an audit row compares (lines in a short text form). */
function auditSnapshot(header: SalesOrderHeaderValues, lines: readonly AuditLine[]) {
  return {
    customerId: header.customerId,
    quotationId: header.quotationId,
    documentDate: header.documentDate,
    customerPoNo: header.customerPoNo,
    customerPoDate: header.customerPoDate,
    expectedDeliveryDate: header.expectedDeliveryDate,
    paymentTermId: header.paymentTermId,
    notes: header.notes,
    lines: lines.map(lineAudit),
    grandTotal: header.grandTotal,
  };
}

function savedSnapshot(row: SalesOrderHeaderRow, lines: readonly SalesOrderLineRow[]) {
  return auditSnapshot(
    row,
    lines.map((line) => ({
      itemId: line.itemId,
      ...lineUnitValuesOf(line),
      rate: line.rate,
      discountPct: line.discountPct,
      gstRate: Number(line.gstRate),
      quotationLineId: line.quotationLineId,
    })),
  );
}

/** What the order being edited already holds. */
interface SavedOrder {
  orderId: string;
  number: string | null;
  documentDate: string;
  customerId: string;
  quotationId: string | null;
  paymentTermId: string | null;
  lines: readonly SavedUnitLine[];
}

function savedValues(row: SalesOrderHeaderRow, lines: readonly SalesOrderLineRow[]): SavedOrder {
  return {
    orderId: row.id,
    number: row.number,
    documentDate: row.documentDate,
    customerId: row.customerId,
    quotationId: row.quotationId,
    paymentTermId: row.paymentTermId,
    lines: lines.map((line) => ({ ...line, sourceLineId: line.quotationLineId })),
  };
}

/**
 * A newly chosen item must be a sales item (`items.is_sales`). An item already on the saved order,
 * or taken over from the quotation line, stays allowed.
 */
function salesItemIssues(
  lines: SalesOrderValues['lines'],
  found: ReadonlyMap<string, DocumentItem>,
  saved: SavedOrder | null,
): FieldIssue[] {
  const savedItemIds = new Set(saved?.lines.map((line) => line.itemId));
  return lines.flatMap((line, index) => {
    const item = found.get(line.itemId);
    if (!item || item.isSales || line.quotationLineId || savedItemIds.has(item.id)) return [];
    return [
      {
        path: `lines.${String(index)}.itemId`,
        code: 'not_sales_item',
        message: `${item.code} is not a sales item. Choose another item, or turn on "Sales item" in the item master.`,
      },
    ];
  });
}

/** Each line's quantities (a box on the quotation line stays the same box here) and issues. */
async function checkLines(t: TenantTx, input: SalesOrderValues, saved: SavedOrder | null) {
  const sources = await loadSourceUnits(
    t,
    quotationLines,
    input.lines.map((line) => line.quotationLineId),
  );
  const lines = input.lines.map((line) => ({ ...line, sourceLineId: line.quotationLineId }));
  const checked = await documentLineIssues(t, lines, { saved: saved?.lines, sources });
  const salesIssues = salesItemIssues(input.lines, checked.items, saved);
  return { ...checked, issues: [...checked.issues, ...salesIssues] };
}

/**
 * Validates a save against the database and computes every amount. One `validation_failed` lists
 * all bad fields (customer, payment term, month of a posted date, quotation, items, units, decimals).
 */
async function prepare(t: TenantTx, input: SalesOrderValues, saved: SavedOrder | null) {
  const customer = await findCustomerParty(t, input.customerId);
  const issues = await referenceIssues([
    customerCheck(customer, input.customerId, saved?.customerId),
    {
      path: 'paymentTermId',
      label: 'Payment term',
      id: input.paymentTermId,
      savedId: saved?.paymentTermId,
      load: (id) => findPaymentTermReference(t, id),
    },
  ]);
  const checked = await checkLines(t, input, saved);
  issues.push(...postedDateIssues(saved, input.documentDate), ...checked.issues);
  // Quotation rules only make sense against a valid customer.
  if (!issues.some((issue) => issue.path === 'customerId')) {
    issues.push(...(await quotationLinkIssues(t, input, saved)));
  }
  throwIssues(issues);
  if (!customer) throw new Error('Customer passed its reference check but was not loaded');

  const taxMode = taxModeFor(await companyStateCode(t), customer.stateCode);
  const lines = input.lines.map((line, i) => normalisePricedLine(line, unitOf(checked.units, i)));
  const priced = priceLines(lines, taxMode);
  const header: SalesOrderHeaderValues = {
    customerId: input.customerId,
    quotationId: input.quotationId,
    documentDate: input.documentDate,
    customerPoNo: input.customerPoNo,
    customerPoDate: input.customerPoDate,
    expectedDeliveryDate: input.expectedDeliveryDate,
    paymentTermId: input.paymentTermId,
    notes: input.notes,
    taxMode,
    ...priced.totals,
  };
  const pricedLines: SalesOrderLineValues[] = priced.lines.map((line, index) => ({
    ...line,
    quotationLineId: input.lines[index]?.quotationLineId ?? null,
  }));
  return { header, lines: pricedLines };
}

/** A delete / line replace refused by a foreign key: another document points at it. */
async function removing<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (pgErrorOf(error)?.code === PG_CODES.foreignKeyViolation) {
      throw new AppError(
        'not_allowed',
        'Another document refers to this sales order, so it cannot be changed or deleted.',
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

/**
 * DRAFT → CONFIRMED with the next number of the document date's month. Returns the audit changes,
 * for the caller's own audit row (`from` is absent when the order is created as CONFIRMED).
 */
async function confirm(
  t: TenantTx,
  ctx: ServiceContext,
  id: string,
  documentDate: string,
  from?: string,
) {
  const number = await nextDocumentNumber(t, 'salesOrder', documentDate);
  await markSalesOrderConfirmed(t, id, number, ctx.scope.userId);
  const status = from === undefined ? { to: 'CONFIRMED' } : { from, to: 'CONFIRMED' };
  return { number: { to: number }, status };
}

// ---------- reads ----------

export async function listSalesOrderPage(
  ctx: ServiceContext,
  query: SalesOrderListQuery,
): Promise<ListPage<SalesOrderRow>> {
  const page = await withTenant(ctx.db, ctx.scope.companyId, (t) => listSalesOrders(t, query));
  return { ...page, items: page.items.map(toSalesOrderRow) };
}

export async function getSalesOrder(ctx: ServiceContext, id: string): Promise<SalesOrder> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const row = await findSalesOrder(t, id);
    if (!row) throw new AppError('not_found', NOT_FOUND);
    return detail(t, row);
  });
}

/**
 * Lines still free for a delivery challan (main unit; quantities on draft challans are taken, except
 * those of `exceptChallanId`, the draft being edited), with the unit and price of the order line. Only a CONFIRMED or PARTLY_DELIVERED order
 * can be delivered against; any other status answers with no lines.
 */
export function getSalesOrderPending(
  ctx: ServiceContext,
  id: string,
  exceptChallanId: string | null,
): Promise<SalesOrderPending> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const row = await findSalesOrder(t, id);
    if (!row) throw new AppError('not_found', NOT_FOUND);
    const lines = DELIVERABLE_STATUSES.has(row.status) ? await findSalesOrderLines(t, id) : [];
    const onDrafts = await draftQtyByOrderLine(t, id, exceptChallanId);
    return {
      salesOrder: toSalesOrderRow(row),
      lines: lines
        .filter((line) => freeToDeliver(line, onDrafts) > 0n)
        .map((line) => ({
          salesOrderLineId: line.id,
          item: itemRefOf(line),
          pendingQty: milliToNumeric(freeToDeliver(line, onDrafts)),
          ...lineUnitRef(line),
          rate: line.rate,
          discountPct: line.discountPct,
          gstRate: Number(line.gstRate),
        })),
    };
  });
}

// ---------- create / edit / delete ----------

export function createSalesOrder(
  ctx: ServiceContext,
  input: SalesOrderValues,
): Promise<SalesOrder> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const prepared = await prepare(t, input, null);
    const id = await insertSalesOrder(t, prepared.header, ctx.scope.userId);
    await replaceSalesOrderLines(t, id, prepared.lines);
    // `prepare` has locked the quotation and checked that it is SENT, as Post does.
    const { documentDate } = prepared.header;
    const confirmed = (await postingRequired(t)) ? {} : await confirm(t, ctx, id, documentDate);
    await audit(t, ctx, {
      action: 'sales.order.create',
      entityId: id,
      changes: { ...createdFields(auditSnapshot(prepared.header, prepared.lines)), ...confirmed },
    });
    return reload(t, id);
  });
}

export function updateSalesOrder(
  ctx: ServiceContext,
  id: string,
  input: SalesOrderValues,
): Promise<SalesOrder> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    const required = await postingRequired(t);
    const refusal = await salesOrderEditRefusal(t, before, required);
    if (refusal !== null) throw new AppError('not_allowed', refusal);

    const beforeLines = await findSalesOrderLines(t, id);
    const prepared = await prepare(t, input, savedValues(before, beforeLines));
    const changes = changedFields(
      savedSnapshot(before, beforeLines),
      auditSnapshot(prepared.header, prepared.lines),
    );
    // Posting not required: saving an older draft posts it, even when no field changed.
    const posts = before.status === DRAFT && !required;
    if (!changes && !posts) return reload(t, id);
    if (changes) {
      await updateSalesOrderHeader(t, id, prepared.header, ctx.scope.userId);
      await removing(() => replaceSalesOrderLines(t, id, prepared.lines));
    }
    const { documentDate } = prepared.header;
    const confirmed = posts ? await confirm(t, ctx, id, documentDate, before.status) : {};
    await audit(t, ctx, {
      action: changes ? 'sales.order.update' : 'sales.order.post',
      entityId: id,
      changes: { ...changes, ...confirmed },
    });
    return reload(t, id);
  });
}

export function deleteSalesOrder(ctx: ServiceContext, id: string): Promise<void> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    requireDraftToChange(before.status, LABEL, 'delete');
    const lines = await findSalesOrderLines(t, id);
    await removing(() => deleteSalesOrderRow(t, id));
    await audit(t, ctx, {
      action: 'sales.order.delete',
      entityId: id,
      changes: { deleted: savedSnapshot(before, lines) },
    });
  });
}

// ---------- post / cancel ----------

export function postSalesOrder(ctx: ServiceContext, id: string): Promise<SalesOrder> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    requireDraftToPost(before.status, LABEL);
    await requireQuotationOpenToPost(t, before.quotationId, before.customerId);
    const changes = await confirm(t, ctx, id, before.documentDate, before.status);
    await audit(t, ctx, { action: 'sales.order.post', entityId: id, changes });
    return reload(t, id);
  });
}

export function cancelSalesOrder(ctx: ServiceContext, id: string): Promise<SalesOrder> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    requirePostedToCancel(before.status, LABEL);
    // The header lock above queues this behind any delivery challan posting against the order
    // (it takes the same row lock), so the delivered quantities read here are final.
    const lines = await findSalesOrderLines(t, id);
    const delivered = lines.some((line) => numericToMilli(line.deliveredQty) > 0n);
    if (delivered || before.status !== 'CONFIRMED') {
      throw new AppError(
        'not_allowed',
        `Goods were already delivered against ${before.number ?? 'this sales order'}, so it can't be cancelled. Cancel those delivery challans first.`,
      );
    }
    await markSalesOrderCancelled(t, id, ctx.scope.userId);
    await audit(t, ctx, {
      action: 'sales.order.cancel',
      entityId: id,
      changes: { status: { from: before.status, to: 'CANCELLED' } },
    });
    return reload(t, id);
  });
}

// ---------- export ----------

export function exportSalesOrders(
  ctx: ServiceContext,
  query: SalesOrderExportQuery,
): Promise<SalesOrderHeaderRow[]> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const rows = await allSalesOrders(t, query);
    await audit(t, ctx, {
      action: 'sales.order.export',
      changes: {
        filters: {
          q: query.q ?? null,
          status: query.status ?? null,
          customerId: query.customerId ?? null,
          quotationId: query.quotationId ?? null,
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
