/**
 * Purchase bill service: draft CRUD, post (PBL number) and cancel. A bill moves NO stock (stock
 * arrives on the GRN). Posted bills are what the supplier is owed: payments (accounts/payment)
 * settle them through `paid_amount`, and the party ledger / outstanding read them. Rules:
 * `bill.rules.ts`. Life cycle (`core/documents.ts`):
 *
 *   DRAFT  — create, edit (full input), delete; no number
 *   POSTED — number `PBL-MMYY-NNNN` from the document date; never edited
 *            (posting not required, `settings/company/purchase-posting.repo.ts` read inside the
 *            transaction: a create, or a save of a draft even unchanged, posts it at once, with
 *            ONE audit row)
 *   CANCELLED — from POSTED only (a draft is deleted instead), and not while a payment that is
 *               not cancelled settles it (`assertBillHasNoPayments`)
 *
 * Every action runs in ONE tenant transaction with its audit row; the bill row is locked
 * (`FOR UPDATE`) first, so an edit, a post and a cancel of the same bill queue instead of racing.
 * Another company's id is "not found" (404).
 */
import { billPaymentStatus, paiseToMoney, toPaise, type PurchaseBill } from '@erp/shared';
import { changedFields, createdFields, writeAudit } from '../../../core/audit/audit.js';
import { AppError } from '../../../core/http/app-error.js';
import { EXPORT_BATCH_SIZE, type ListPage } from '../../../core/list/list-page.js';
import { nextDocumentNumber } from '../../../core/numbering/numbering.service.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { assertBillHasNoPayments } from '../../accounts/payment/payment-guards.js';
import { findPurchasePosting } from '../../settings/company/purchase-posting.repo.js';
import { lineQuantities, lineUnitValuesOf } from '../../documents/line-units.js';
import {
  allBills,
  billGoodsReceipts,
  billLines,
  deleteBill,
  findBill,
  insertBill,
  listBills,
  markBillCancelled,
  markBillPosted,
  replaceBillContent,
  updateBill,
  type BillExportQuery,
  type BillHeaderValues,
  type BillLineRow,
  type BillLineValues,
  type BillListQuery,
  type BillRow,
  type GoodsReceiptLink,
} from './bill.repo.js';
import {
  assertBillPostable,
  assertSupplierBillNoFree,
  prepareBill,
  type BillData,
  type PreparedBill,
} from './bill.rules.js';

const ENTITY = 'purchaseBill';
const NOT_FOUND = 'This purchase bill was not found. It may have been deleted.';

export type PurchaseBillRow = Omit<PurchaseBill, 'lines'>;

/** A bill row with its GRN numbers (export). */
export interface BillExportRow extends BillRow {
  goodsReceipts: GoodsReceiptLink[];
}

// ---------------------------------------------------------------------------------------------
// Mapping

function toBillRow(row: BillRow, goodsReceipts: readonly GoodsReceiptLink[]): PurchaseBillRow {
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
    purchaseOrder:
      row.purchaseOrderId === null
        ? null
        : { id: row.purchaseOrderId, number: row.purchaseOrderNumber ?? '' },
    goodsReceipts: [...goodsReceipts],
    supplierBillNo: row.supplierBillNo,
    supplierBillDate: row.supplierBillDate,
    dueDate: row.dueDate,
    paymentTerm:
      row.paymentTermId !== null && row.paymentTermName !== null
        ? { id: row.paymentTermId, name: row.paymentTermName }
        : null,
    taxMode: row.taxMode,
    taxableTotal: row.taxableTotal,
    cgstTotal: row.cgstTotal,
    sgstTotal: row.sgstTotal,
    igstTotal: row.igstTotal,
    grandTotal: row.grandTotal,
    paidAmount: row.paidAmount,
    balance: paiseToMoney(toPaise(row.grandTotal) - toPaise(row.paidAmount)),
    paymentStatus: billPaymentStatus(row.grandTotal, row.paidAmount),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    postedAt: row.postedAt?.toISOString() ?? null,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
  };
}

function toBill(
  row: BillRow,
  lines: readonly BillLineRow[],
  goodsReceipts: readonly GoodsReceiptLink[],
): PurchaseBill {
  return {
    ...toBillRow(row, goodsReceipts),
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
      ...lineQuantities(line),
      rate: line.rate,
      discountPct: line.discountPct,
      gstRate: Number(line.gstRate),
      taxableAmount: line.taxableAmount,
      cgstAmount: line.cgstAmount,
      sgstAmount: line.sgstAmount,
      igstAmount: line.igstAmount,
      lineTotal: line.lineTotal,
      goodsReceiptLineId: line.goodsReceiptLineId,
    })),
  };
}

// ---------------------------------------------------------------------------------------------
// Helpers

interface LoadedBill {
  row: BillRow;
  lines: BillLineRow[];
  goodsReceipts: GoodsReceiptLink[];
}

async function load(t: TenantTx, id: string, forUpdate = false): Promise<LoadedBill | null> {
  const row = await findBill(t, id, { forUpdate });
  if (!row) return null;
  const lines = await billLines(t, id);
  const goodsReceipts = (await billGoodsReceipts(t, [id])).get(id) ?? [];
  return { row, lines, goodsReceipts };
}

async function locked(t: TenantTx, id: string): Promise<LoadedBill> {
  const bill = await load(t, id, true);
  if (!bill) throw new AppError('not_found', NOT_FOUND);
  return bill;
}

async function reread(t: TenantTx, id: string): Promise<PurchaseBill> {
  const bill = await load(t, id);
  if (!bill) throw new Error(`Purchase bill ${id} vanished inside its own transaction`);
  return toBill(bill.row, bill.lines, bill.goodsReceipts);
}

const STATUS_WORD = { DRAFT: 'a draft', POSTED: 'posted', CANCELLED: 'cancelled' } as const;

function assertDraft(row: BillRow): void {
  if (row.status !== 'DRAFT') {
    throw new AppError(
      'not_allowed',
      `This bill is ${STATUS_WORD[row.status]}. Only a draft can be changed or deleted.`,
    );
  }
}

function headerOf(row: BillRow): BillHeaderValues {
  return {
    supplierId: row.supplierId,
    purchaseOrderId: row.purchaseOrderId,
    supplierBillNo: row.supplierBillNo,
    supplierBillDate: row.supplierBillDate,
    documentDate: row.documentDate,
    dueDate: row.dueDate,
    paymentTermId: row.paymentTermId,
    notes: row.notes,
    taxMode: row.taxMode,
    taxableTotal: row.taxableTotal,
    cgstTotal: row.cgstTotal,
    sgstTotal: row.sgstTotal,
    igstTotal: row.igstTotal,
    grandTotal: row.grandTotal,
  };
}

/** The stored values of a line, in a fixed key order (comparison and audit). */
function lineValuesOf(line: BillLineValues): BillLineValues {
  return {
    itemId: line.itemId,
    ...lineUnitValuesOf(line),
    rate: line.rate,
    discountPct: line.discountPct,
    gstRate: line.gstRate,
    taxableAmount: line.taxableAmount,
    cgstAmount: line.cgstAmount,
    sgstAmount: line.sgstAmount,
    igstAmount: line.igstAmount,
    lineTotal: line.lineTotal,
    goodsReceiptLineId: line.goodsReceiptLineId,
  };
}

/** Audit form of the lines: what the user entered (amounts follow from it). */
function auditLines(lines: readonly BillLineValues[]) {
  return lines.map((line) => ({
    itemId: line.itemId,
    ...lineUnitValuesOf(line),
    rate: line.rate,
    discountPct: line.discountPct,
    gstRate: line.gstRate,
    goodsReceiptLineId: line.goodsReceiptLineId,
  }));
}

function editChanges(before: LoadedBill, prepared: PreparedBill): Record<string, unknown> | null {
  const changes: Record<string, unknown> = {
    ...(changedFields(headerOf(before.row), prepared.header) ?? {}),
  };
  const beforeGrns = before.goodsReceipts.map((grn) => grn.id).sort();
  const afterGrns = [...prepared.goodsReceiptIds].sort();
  if (JSON.stringify(beforeGrns) !== JSON.stringify(afterGrns)) {
    changes.goodsReceiptIds = { from: beforeGrns, to: afterGrns };
  }
  const beforeLines = before.lines.map(lineValuesOf);
  const afterLines = prepared.lines.map(lineValuesOf);
  if (JSON.stringify(beforeLines) !== JSON.stringify(afterLines)) {
    changes.lines = { from: auditLines(beforeLines), to: auditLines(afterLines) };
  }
  return Object.keys(changes).length > 0 ? changes : null;
}

/** Posting not required: the save itself posts the bill. */
async function savePosts(t: TenantTx): Promise<boolean> {
  return !(await findPurchasePosting(t)).purchaseBillPostingRequired;
}

/**
 * DRAFT → POSTED: checks the bill as it is stored, under locks, and numbers it. Returns the audit
 * changes, for the caller's own audit row (`from` is absent when the bill is created as POSTED).
 */
async function postLoaded(t: TenantTx, ctx: ServiceContext, bill: LoadedBill, from?: string) {
  const { row, lines, goodsReceipts } = bill;
  await assertBillPostable(
    t,
    row,
    lines.map((line) => ({
      path: `lines.${String(line.lineNo - 1)}`,
      itemId: line.itemId,
      qty: line.qty,
      goodsReceiptLineId: line.goodsReceiptLineId,
      itemCode: line.itemCode,
      uomCode: line.uomCode,
    })),
    goodsReceipts.map((grn) => grn.id),
  );
  const number = await nextDocumentNumber(t, 'purchaseBill', row.documentDate);
  await markBillPosted(t, row.id, number, ctx.scope.userId);
  return {
    status: from === undefined ? { to: 'POSTED' } : { from, to: 'POSTED' },
    number: { to: number },
  };
}

// ---------------------------------------------------------------------------------------------
// Reads

export function listBillPage(
  ctx: ServiceContext,
  query: BillListQuery,
): Promise<ListPage<PurchaseBillRow>> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const page = await listBills(t, query);
    const links = await billGoodsReceipts(
      t,
      page.items.map((row) => row.id),
    );
    return { ...page, items: page.items.map((row) => toBillRow(row, links.get(row.id) ?? [])) };
  });
}

export async function getBill(ctx: ServiceContext, id: string): Promise<PurchaseBill> {
  const bill = await withTenant(ctx.db, ctx.scope.companyId, (t) => load(t, id));
  if (!bill) throw new AppError('not_found', NOT_FOUND);
  return toBill(bill.row, bill.lines, bill.goodsReceipts);
}

/** Every bill of the current filters (all pages) with its GRN numbers, audited as one export. */
export function exportBills(ctx: ServiceContext, query: BillExportQuery): Promise<BillExportRow[]> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const rows = await allBills(t, query);
    const result: BillExportRow[] = [];
    for (let start = 0; start < rows.length; start += EXPORT_BATCH_SIZE) {
      const batch = rows.slice(start, start + EXPORT_BATCH_SIZE);
      const links = await billGoodsReceipts(
        t,
        batch.map((row) => row.id),
      );
      for (const row of batch) result.push({ ...row, goodsReceipts: links.get(row.id) ?? [] });
    }
    await writeAudit(t.tx, ctx.scope, {
      action: 'purchase.bill.export',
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
    return result;
  });
}

// ---------------------------------------------------------------------------------------------
// Draft writes

export function createBill(ctx: ServiceContext, input: BillData): Promise<PurchaseBill> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const posts = await savePosts(t);
    const prepared = await prepareBill(t, input, null, { exceptBillId: null, posts });
    const { header } = prepared;
    await assertSupplierBillNoFree(t, header.supplierId, header.supplierBillNo, null);
    const id = await insertBill(t, header, ctx.scope.userId);
    await replaceBillContent(t, id, prepared.lines, prepared.goodsReceiptIds);
    const posted = posts ? await postLoaded(t, ctx, await locked(t, id)) : {};
    await writeAudit(t.tx, ctx.scope, {
      action: 'purchase.bill.create',
      entityType: ENTITY,
      entityId: id,
      changes: {
        ...createdFields({
          ...header,
          status: 'DRAFT',
          goodsReceiptIds: prepared.goodsReceiptIds,
          lines: auditLines(prepared.lines),
        }),
        ...posted,
      },
    });
    return reread(t, id);
  });
}

export function updateBillDraft(
  ctx: ServiceContext,
  id: string,
  input: BillData,
): Promise<PurchaseBill> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await locked(t, id);
    assertDraft(before.row);
    const posts = await savePosts(t);
    const prepared = await prepareBill(
      t,
      input,
      {
        supplierId: before.row.supplierId,
        paymentTermId: before.row.paymentTermId,
        lines: before.lines.map((line) => ({ ...line, sourceLineId: line.goodsReceiptLineId })),
      },
      { exceptBillId: id, posts },
    );
    const { header } = prepared;
    await assertSupplierBillNoFree(t, header.supplierId, header.supplierBillNo, id);
    const changes = editChanges(before, prepared);
    if (!changes && !posts) return toBill(before.row, before.lines, before.goodsReceipts);
    if (changes) {
      await updateBill(t, id, header, ctx.scope.userId);
      await replaceBillContent(t, id, prepared.lines, prepared.goodsReceiptIds);
    }
    const posted = posts ? await postLoaded(t, ctx, await locked(t, id), before.row.status) : {};
    await writeAudit(t.tx, ctx.scope, {
      action: changes ? 'purchase.bill.update' : 'purchase.bill.post',
      entityType: ENTITY,
      entityId: id,
      changes: { ...changes, ...posted },
    });
    return reread(t, id);
  });
}

export function deleteBillDraft(ctx: ServiceContext, id: string): Promise<void> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await locked(t, id);
    assertDraft(before.row);
    await deleteBill(t, id);
    await writeAudit(t.tx, ctx.scope, {
      action: 'purchase.bill.delete',
      entityType: ENTITY,
      entityId: id,
      changes: {
        supplierId: { from: before.row.supplierId },
        supplierBillNo: { from: before.row.supplierBillNo },
        grandTotal: { from: before.row.grandTotal },
      },
    });
  });
}

// ---------------------------------------------------------------------------------------------
// Post and cancel

export function postBill(ctx: ServiceContext, id: string): Promise<PurchaseBill> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const bill = await locked(t, id);
    const { status } = bill.row;
    if (status !== 'DRAFT') {
      throw new AppError('not_allowed', `This bill is already ${STATUS_WORD[status]}.`);
    }
    const changes = await postLoaded(t, ctx, bill, status);
    await writeAudit(t.tx, ctx.scope, {
      action: 'purchase.bill.post',
      entityType: ENTITY,
      entityId: id,
      changes,
    });
    return reread(t, id);
  });
}

export function cancelBill(ctx: ServiceContext, id: string): Promise<PurchaseBill> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const { row } = await locked(t, id);
    if (row.status === 'DRAFT') {
      throw new AppError('not_allowed', 'This bill is a draft. Delete it instead of cancelling.');
    }
    if (row.status === 'CANCELLED') {
      throw new AppError('not_allowed', 'This bill is already cancelled.');
    }
    await assertBillHasNoPayments(t, id);
    await markBillCancelled(t, id, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: 'purchase.bill.cancel',
      entityType: ENTITY,
      entityId: id,
      changes: { status: { from: 'POSTED', to: 'CANCELLED' }, number: { from: row.number } },
    });
    return reread(t, id);
  });
}
