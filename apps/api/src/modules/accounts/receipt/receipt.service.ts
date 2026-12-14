/**
 * Receipt service (RCP): draft CRUD, post and cancel, the open items a receipt can settle, and the
 * export (mirrors `payment.service.ts`). Rules: `receipt.rules.ts`. Life cycle
 * (`core/documents.ts`):
 *
 *   DRAFT     — create, edit (full input), delete; no number; invoices untouched
 *   POSTED    — number `RCP-MMYY-NNNN` from the receipt date; each settled invoice's `paid_amount`
 *               goes up by its line (re-checked under locks first); never edited
 *   CANCELLED — from POSTED only: the paid amounts go back down (a draft is deleted instead)
 *
 * Every action runs in ONE tenant transaction with its audit row; the receipt row is locked
 * (`FOR UPDATE`) first, so an edit, a post and a cancel of the same receipt queue instead of
 * racing. Another company's id is "not found" (404).
 */
import { paiseToMoney, toPaise, type Receipt, type ReceivableOpenItems } from '@erp/shared';
import { changedFields, createdFields, writeAudit } from '../../../core/audit/audit.js';
import { AppError } from '../../../core/http/app-error.js';
import type { ListPage } from '../../../core/list/list-page.js';
import { nextDocumentNumber } from '../../../core/numbering/numbering.service.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { customerOpeningSettlement } from './receipt-guards.js';
import {
  addToInvoicePaid,
  customerOnAccount,
  findInvoiceRefs,
  findReceiptCustomer,
  openInvoices,
} from './receipt-targets.repo.js';
import {
  allReceipts,
  deleteReceipt,
  findReceipt,
  insertReceipt,
  listReceipts,
  markReceiptCancelled,
  markReceiptPosted,
  receiptAllocationRows,
  replaceReceiptAllocations,
  updateReceipt,
  type ReceiptAllocationRow,
  type ReceiptAllocationValues,
  type ReceiptExportQuery,
  type ReceiptHeaderValues,
  type ReceiptListQuery,
  type ReceiptRow,
} from './receipt.repo.js';
import { prepareReceipt, type ReceiptData } from './receipt.rules.js';

const ENTITY = 'receipt';
const NOT_FOUND = 'This receipt was not found. It may have been deleted.';
const CUSTOMER_NOT_FOUND = 'This customer was not found. Choose one from the list.';

export type ReceiptListRow = Omit<Receipt, 'allocations'>;

// ---------------------------------------------------------------------------------------------
// Mapping

function toReceiptRow(row: ReceiptRow): ReceiptListRow {
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    documentDate: row.documentDate,
    notes: row.notes,
    customer: { id: row.customerId, code: row.customerCode, name: row.customerName },
    mode: row.mode,
    referenceNo: row.referenceNo,
    referenceDate: row.referenceDate,
    amount: row.amount,
    tdsAmount: row.tdsAmount,
    allocatedTotal: row.allocatedTotal,
    onAccountAmount: row.onAccountAmount,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    postedAt: row.postedAt?.toISOString() ?? null,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
  };
}

function toReceipt(row: ReceiptRow, allocations: readonly ReceiptAllocationRow[]): Receipt {
  return {
    ...toReceiptRow(row),
    allocations: allocations.map((line) => ({
      id: line.id,
      targetType: line.targetType,
      invoice:
        line.salesInvoiceId === null || line.invoiceDate === null
          ? null
          : {
              id: line.salesInvoiceId,
              // Only posted invoices can be settled, and a posted invoice keeps its number.
              number: line.invoiceNumber ?? '',
              documentDate: line.invoiceDate,
              dueDate: line.invoiceDueDate,
              grandTotal: line.invoiceGrandTotal ?? '0.00',
            },
      amount: line.amount,
    })),
  };
}

// ---------------------------------------------------------------------------------------------
// Helpers

interface LoadedReceipt {
  row: ReceiptRow;
  allocations: ReceiptAllocationRow[];
}

async function load(t: TenantTx, id: string, forUpdate = false): Promise<LoadedReceipt | null> {
  const row = await findReceipt(t, id, { forUpdate });
  if (!row) return null;
  return { row, allocations: await receiptAllocationRows(t, id) };
}

async function locked(t: TenantTx, id: string): Promise<LoadedReceipt> {
  const receipt = await load(t, id, true);
  if (!receipt) throw new AppError('not_found', NOT_FOUND);
  return receipt;
}

async function reread(t: TenantTx, id: string): Promise<Receipt> {
  const receipt = await load(t, id);
  if (!receipt) throw new Error(`Receipt ${id} vanished inside its own transaction`);
  return toReceipt(receipt.row, receipt.allocations);
}

const STATUS_WORD = { DRAFT: 'a draft', POSTED: 'posted', CANCELLED: 'cancelled' } as const;

function assertDraft(row: ReceiptRow): void {
  if (row.status !== 'DRAFT') {
    throw new AppError(
      'not_allowed',
      `This receipt is ${STATUS_WORD[row.status]}. Only a draft can be changed or deleted.`,
    );
  }
}

function headerOf(row: ReceiptRow): ReceiptHeaderValues {
  return {
    customerId: row.customerId,
    documentDate: row.documentDate,
    mode: row.mode,
    referenceNo: row.referenceNo,
    referenceDate: row.referenceDate,
    amount: row.amount,
    tdsAmount: row.tdsAmount,
    allocatedTotal: row.allocatedTotal,
    onAccountAmount: row.onAccountAmount,
    notes: row.notes,
  };
}

/** The stored values of allocations, in a fixed key order (comparison and audit). */
function allocationValuesOf(lines: readonly ReceiptAllocationValues[]): ReceiptAllocationValues[] {
  return lines.map((line) => ({
    targetType: line.targetType,
    salesInvoiceId: line.salesInvoiceId,
    amount: line.amount,
  }));
}

/** A stored receipt as the rules' input (post time re-checks the saved draft). */
function dataOf(receipt: LoadedReceipt): ReceiptData {
  const { row } = receipt;
  return {
    customerId: row.customerId,
    documentDate: row.documentDate,
    mode: row.mode,
    referenceNo: row.referenceNo,
    referenceDate: row.referenceDate,
    amount: row.amount,
    tdsAmount: row.tdsAmount,
    notes: row.notes,
    allocations: allocationValuesOf(receipt.allocations),
  };
}

/** Raises (post) or lowers (cancel) each settled invoice's paid amount; locked in id order. */
async function applyToInvoices(
  t: TenantTx,
  allocations: readonly ReceiptAllocationValues[],
  sign: 1n | -1n,
): Promise<void> {
  const perInvoice = new Map<string, bigint>();
  for (const line of allocations) {
    if (line.salesInvoiceId === null) continue;
    perInvoice.set(
      line.salesInvoiceId,
      (perInvoice.get(line.salesInvoiceId) ?? 0n) + toPaise(line.amount),
    );
  }
  const ids = [...perInvoice.keys()].sort();
  // Cancel needs the locks too (post locked them in `prepareReceipt`; locking again is a no-op).
  await findInvoiceRefs(t, ids, { lock: true });
  for (const id of ids) {
    await addToInvoicePaid(t, id, paiseToMoney(sign * (perInvoice.get(id) ?? 0n)));
  }
}

// ---------------------------------------------------------------------------------------------
// Reads

export async function listReceiptPage(
  ctx: ServiceContext,
  query: ReceiptListQuery,
): Promise<ListPage<ReceiptListRow>> {
  const page = await withTenant(ctx.db, ctx.scope.companyId, (t) => listReceipts(t, query));
  return { ...page, items: page.items.map(toReceiptRow) };
}

export async function getReceipt(ctx: ServiceContext, id: string): Promise<Receipt> {
  const receipt = await withTenant(ctx.db, ctx.scope.companyId, (t) => load(t, id));
  if (!receipt) throw new AppError('not_found', NOT_FOUND);
  return toReceipt(receipt.row, receipt.allocations);
}

/** Every receipt of the current filters (all pages), audited as one export. */
export function exportReceipts(
  ctx: ServiceContext,
  query: ReceiptExportQuery,
): Promise<ReceiptRow[]> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const rows = await allReceipts(t, query);
    await writeAudit(t.tx, ctx.scope, {
      action: 'accounts.receipt.export',
      entityType: ENTITY,
      changes: {
        filters: {
          q: query.q ?? null,
          status: query.status ?? null,
          customerId: query.customerId ?? null,
          mode: query.mode ?? null,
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

/**
 * What a receipt from the customer can settle: its posted invoices with a balance (dated on or
 * before `asOf`), oldest due first, and its opening balance if any is left (dated on or before
 * `asOf`).
 */
export function receivableOpenItems(
  ctx: ServiceContext,
  query: { customerId: string; asOf?: string | undefined },
): Promise<ReceivableOpenItems> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const customer = await findReceiptCustomer(t, query.customerId);
    if (!customer) throw new AppError('not_found', CUSTOMER_NOT_FOUND);
    const invoices = await openInvoices(t, customer.id, query.asOf);
    const items: ReceivableOpenItems['items'] = [];
    const opening = toPaise(customer.openingBalance);
    const openingDate = customer.openingBalanceDate;
    if (
      opening > 0n &&
      openingDate !== null &&
      (query.asOf === undefined || openingDate <= query.asOf)
    ) {
      const { settled } = await customerOpeningSettlement(t, customer.id);
      if (opening > settled) {
        items.push({
          targetType: 'OPENING',
          salesInvoiceId: null,
          number: null,
          documentDate: openingDate,
          dueDate: openingDate,
          total: customer.openingBalance,
          paid: paiseToMoney(settled),
          balance: paiseToMoney(opening - settled),
        });
      }
    }
    for (const invoice of invoices) {
      items.push({
        targetType: 'INVOICE',
        salesInvoiceId: invoice.id,
        number: invoice.number,
        documentDate: invoice.documentDate,
        dueDate: invoice.dueDate,
        total: invoice.grandTotal,
        paid: invoice.paidAmount,
        balance: paiseToMoney(toPaise(invoice.grandTotal) - toPaise(invoice.paidAmount)),
      });
    }
    // The opening balance is the oldest debt: it stays first unless an invoice is due before it.
    items.sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0));
    return {
      customer: { id: customer.id, code: customer.code, name: customer.name },
      items,
      onAccount: await customerOnAccount(t, customer.id),
    };
  });
}

// ---------------------------------------------------------------------------------------------
// Draft writes

export function createReceipt(ctx: ServiceContext, input: ReceiptData): Promise<Receipt> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const prepared = await prepareReceipt(t, input, { savedCustomerId: null, lock: false });
    const id = await insertReceipt(t, prepared.header, ctx.scope.userId);
    await replaceReceiptAllocations(t, id, prepared.allocations);
    await writeAudit(t.tx, ctx.scope, {
      action: 'accounts.receipt.create',
      entityType: ENTITY,
      entityId: id,
      changes: createdFields({
        ...prepared.header,
        status: 'DRAFT',
        allocations: prepared.allocations,
      }),
    });
    return reread(t, id);
  });
}

export function updateReceiptDraft(
  ctx: ServiceContext,
  id: string,
  input: ReceiptData,
): Promise<Receipt> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await locked(t, id);
    assertDraft(before.row);
    const prepared = await prepareReceipt(t, input, {
      savedCustomerId: before.row.customerId,
      lock: false,
    });
    const changes: Record<string, unknown> = {
      ...(changedFields(headerOf(before.row), prepared.header) ?? {}),
    };
    const beforeLines = allocationValuesOf(before.allocations);
    if (JSON.stringify(beforeLines) !== JSON.stringify(prepared.allocations)) {
      changes.allocations = { from: beforeLines, to: prepared.allocations };
    }
    if (Object.keys(changes).length === 0) return toReceipt(before.row, before.allocations);
    await updateReceipt(t, id, prepared.header, ctx.scope.userId);
    await replaceReceiptAllocations(t, id, prepared.allocations);
    await writeAudit(t.tx, ctx.scope, {
      action: 'accounts.receipt.update',
      entityType: ENTITY,
      entityId: id,
      changes,
    });
    return reread(t, id);
  });
}

export function deleteReceiptDraft(ctx: ServiceContext, id: string): Promise<void> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await locked(t, id);
    assertDraft(before.row);
    await deleteReceipt(t, id);
    await writeAudit(t.tx, ctx.scope, {
      action: 'accounts.receipt.delete',
      entityType: ENTITY,
      entityId: id,
      changes: {
        customerId: { from: before.row.customerId },
        amount: { from: before.row.amount },
      },
    });
  });
}

// ---------------------------------------------------------------------------------------------
// Post and cancel

export function postReceipt(ctx: ServiceContext, id: string): Promise<Receipt> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const receipt = await locked(t, id);
    if (receipt.row.status !== 'DRAFT') {
      throw new AppError(
        'not_allowed',
        `This receipt is already ${STATUS_WORD[receipt.row.status]}.`,
      );
    }
    // Re-checks the saved draft under locks (invoices, and the customer for the opening balance).
    const prepared = await prepareReceipt(t, dataOf(receipt), {
      savedCustomerId: receipt.row.customerId,
      lock: true,
    });
    await applyToInvoices(t, prepared.allocations, 1n);
    const number = await nextDocumentNumber(t, 'receipt', receipt.row.documentDate);
    await markReceiptPosted(t, id, number, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: 'accounts.receipt.post',
      entityType: ENTITY,
      entityId: id,
      changes: { status: { from: 'DRAFT', to: 'POSTED' }, number: { to: number } },
    });
    return reread(t, id);
  });
}

export function cancelReceipt(ctx: ServiceContext, id: string): Promise<Receipt> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const { row, allocations } = await locked(t, id);
    if (row.status === 'DRAFT') {
      throw new AppError(
        'not_allowed',
        'This receipt is a draft. Delete it instead of cancelling.',
      );
    }
    if (row.status === 'CANCELLED') {
      throw new AppError('not_allowed', 'This receipt is already cancelled.');
    }
    await applyToInvoices(t, allocationValuesOf(allocations), -1n);
    await markReceiptCancelled(t, id, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: 'accounts.receipt.cancel',
      entityType: ENTITY,
      entityId: id,
      changes: { status: { from: 'POSTED', to: 'CANCELLED' }, number: { from: row.number } },
    });
    return reread(t, id);
  });
}
