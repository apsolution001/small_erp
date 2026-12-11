/**
 * Payment service (PAY): draft CRUD, post and cancel, the open items a payment can settle, and the
 * export. Rules: `payment.rules.ts`. Life cycle (`core/documents.ts`):
 *
 *   DRAFT     — create, edit (full input), delete; no number; bills untouched
 *   POSTED    — number `PAY-MMYY-NNNN` from the payment date; each settled bill's `paid_amount`
 *               goes up by its line (re-checked under locks first); never edited
 *   CANCELLED — from POSTED only: the paid amounts go back down (a draft is deleted instead)
 *
 * Every action runs in ONE tenant transaction with its audit row; the payment row is locked
 * (`FOR UPDATE`) first, so an edit, a post and a cancel of the same payment queue instead of
 * racing. Another company's id is "not found" (404).
 */
import { paiseToMoney, toPaise, type Payment, type PayableOpenItems } from '@erp/shared';
import { changedFields, createdFields, writeAudit } from '../../../core/audit/audit.js';
import { AppError } from '../../../core/http/app-error.js';
import type { ListPage } from '../../../core/list/list-page.js';
import { nextDocumentNumber } from '../../../core/numbering/numbering.service.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { openingSettlement } from './payment-guards.js';
import {
  addToBillPaid,
  findBillRefs,
  findPaymentSupplier,
  openBills,
  supplierOnAccount,
} from './payment-targets.repo.js';
import {
  allPayments,
  deletePayment,
  findPayment,
  insertPayment,
  listPayments,
  markPaymentCancelled,
  markPaymentPosted,
  paymentAllocationRows,
  replaceAllocations,
  updatePayment,
  type AllocationRow,
  type AllocationValues,
  type PaymentExportQuery,
  type PaymentHeaderValues,
  type PaymentListQuery,
  type PaymentRow,
} from './payment.repo.js';
import { preparePayment, type PaymentData } from './payment.rules.js';

const ENTITY = 'payment';
const NOT_FOUND = 'This payment was not found. It may have been deleted.';
const SUPPLIER_NOT_FOUND = 'This supplier was not found. Choose one from the list.';

export type PaymentListRow = Omit<Payment, 'allocations'>;

// ---------------------------------------------------------------------------------------------
// Mapping

function toPaymentRow(row: PaymentRow): PaymentListRow {
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    documentDate: row.documentDate,
    notes: row.notes,
    supplier: { id: row.supplierId, code: row.supplierCode, name: row.supplierName },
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

function toPayment(row: PaymentRow, allocations: readonly AllocationRow[]): Payment {
  return {
    ...toPaymentRow(row),
    allocations: allocations.map((line) => ({
      id: line.id,
      targetType: line.targetType,
      bill:
        line.purchaseBillId === null || line.billDate === null
          ? null
          : {
              id: line.purchaseBillId,
              // Only posted bills can be settled, and a posted bill keeps its number.
              number: line.billNumber ?? '',
              documentDate: line.billDate,
              dueDate: line.billDueDate,
              supplierBillNo: line.supplierBillNo ?? '',
              grandTotal: line.billGrandTotal ?? '0.00',
            },
      amount: line.amount,
    })),
  };
}

// ---------------------------------------------------------------------------------------------
// Helpers

interface LoadedPayment {
  row: PaymentRow;
  allocations: AllocationRow[];
}

async function load(t: TenantTx, id: string, forUpdate = false): Promise<LoadedPayment | null> {
  const row = await findPayment(t, id, { forUpdate });
  if (!row) return null;
  return { row, allocations: await paymentAllocationRows(t, id) };
}

async function locked(t: TenantTx, id: string): Promise<LoadedPayment> {
  const payment = await load(t, id, true);
  if (!payment) throw new AppError('not_found', NOT_FOUND);
  return payment;
}

async function reread(t: TenantTx, id: string): Promise<Payment> {
  const payment = await load(t, id);
  if (!payment) throw new Error(`Payment ${id} vanished inside its own transaction`);
  return toPayment(payment.row, payment.allocations);
}

const STATUS_WORD = { DRAFT: 'a draft', POSTED: 'posted', CANCELLED: 'cancelled' } as const;

function assertDraft(row: PaymentRow): void {
  if (row.status !== 'DRAFT') {
    throw new AppError(
      'not_allowed',
      `This payment is ${STATUS_WORD[row.status]}. Only a draft can be changed or deleted.`,
    );
  }
}

function headerOf(row: PaymentRow): PaymentHeaderValues {
  return {
    supplierId: row.supplierId,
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
function allocationValuesOf(lines: readonly AllocationValues[]): AllocationValues[] {
  return lines.map((line) => ({
    targetType: line.targetType,
    purchaseBillId: line.purchaseBillId,
    amount: line.amount,
  }));
}

/** A stored payment as the rules' input (post time re-checks the saved draft). */
function dataOf(payment: LoadedPayment): PaymentData {
  const { row } = payment;
  return {
    supplierId: row.supplierId,
    documentDate: row.documentDate,
    mode: row.mode,
    referenceNo: row.referenceNo,
    referenceDate: row.referenceDate,
    amount: row.amount,
    tdsAmount: row.tdsAmount,
    notes: row.notes,
    allocations: allocationValuesOf(payment.allocations),
  };
}

/** Raises (post) or lowers (cancel) each settled bill's paid amount; bills locked in id order. */
async function applyToBills(
  t: TenantTx,
  allocations: readonly AllocationValues[],
  sign: 1n | -1n,
): Promise<void> {
  const perBill = new Map<string, bigint>();
  for (const line of allocations) {
    if (line.purchaseBillId === null) continue;
    perBill.set(
      line.purchaseBillId,
      (perBill.get(line.purchaseBillId) ?? 0n) + toPaise(line.amount),
    );
  }
  const ids = [...perBill.keys()].sort();
  // Cancel needs the locks too (post locked them in `preparePayment`; locking again is a no-op).
  await findBillRefs(t, ids, { lock: true });
  for (const id of ids) {
    await addToBillPaid(t, id, paiseToMoney(sign * (perBill.get(id) ?? 0n)));
  }
}

// ---------------------------------------------------------------------------------------------
// Reads

export async function listPaymentPage(
  ctx: ServiceContext,
  query: PaymentListQuery,
): Promise<ListPage<PaymentListRow>> {
  const page = await withTenant(ctx.db, ctx.scope.companyId, (t) => listPayments(t, query));
  return { ...page, items: page.items.map(toPaymentRow) };
}

export async function getPayment(ctx: ServiceContext, id: string): Promise<Payment> {
  const payment = await withTenant(ctx.db, ctx.scope.companyId, (t) => load(t, id));
  if (!payment) throw new AppError('not_found', NOT_FOUND);
  return toPayment(payment.row, payment.allocations);
}

/** Every payment of the current filters (all pages), audited as one export. */
export function exportPayments(
  ctx: ServiceContext,
  query: PaymentExportQuery,
): Promise<PaymentRow[]> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const rows = await allPayments(t, query);
    await writeAudit(t.tx, ctx.scope, {
      action: 'accounts.payment.export',
      entityType: ENTITY,
      changes: {
        filters: {
          q: query.q ?? null,
          status: query.status ?? null,
          supplierId: query.supplierId ?? null,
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
 * What a payment to the supplier can settle: its posted bills with a balance (dated on or before
 * `asOf`), oldest due first, then its opening balance if any is left (dated on or before `asOf`).
 */
export function payableOpenItems(
  ctx: ServiceContext,
  query: { supplierId: string; asOf?: string | undefined },
): Promise<PayableOpenItems> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const supplier = await findPaymentSupplier(t, query.supplierId);
    if (!supplier) throw new AppError('not_found', SUPPLIER_NOT_FOUND);
    const bills = await openBills(t, supplier.id, query.asOf);
    const items: PayableOpenItems['items'] = [];
    const opening = toPaise(supplier.openingBalance);
    const openingDate = supplier.openingBalanceDate;
    if (
      opening > 0n &&
      openingDate !== null &&
      (query.asOf === undefined || openingDate <= query.asOf)
    ) {
      const { settled } = await openingSettlement(t, supplier.id);
      if (opening > settled) {
        items.push({
          targetType: 'OPENING',
          purchaseBillId: null,
          number: null,
          supplierBillNo: null,
          documentDate: openingDate,
          dueDate: openingDate,
          total: supplier.openingBalance,
          taxable: '0.00',
          paid: paiseToMoney(settled),
          balance: paiseToMoney(opening - settled),
        });
      }
    }
    for (const bill of bills) {
      items.push({
        targetType: 'BILL',
        purchaseBillId: bill.id,
        number: bill.number,
        supplierBillNo: bill.supplierBillNo,
        documentDate: bill.documentDate,
        dueDate: bill.dueDate,
        total: bill.grandTotal,
        taxable: bill.taxableTotal,
        paid: bill.paidAmount,
        balance: paiseToMoney(toPaise(bill.grandTotal) - toPaise(bill.paidAmount)),
      });
    }
    // The opening balance is the oldest debt: it stays first unless a bill is due before it.
    items.sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0));
    return {
      supplier: {
        id: supplier.id,
        code: supplier.code,
        name: supplier.name,
        tdsPct: supplier.tdsPct,
      },
      items,
      onAccount: await supplierOnAccount(t, supplier.id),
    };
  });
}

// ---------------------------------------------------------------------------------------------
// Draft writes

export function createPayment(ctx: ServiceContext, input: PaymentData): Promise<Payment> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const prepared = await preparePayment(t, input, { savedSupplierId: null, lock: false });
    const id = await insertPayment(t, prepared.header, ctx.scope.userId);
    await replaceAllocations(t, id, prepared.allocations);
    await writeAudit(t.tx, ctx.scope, {
      action: 'accounts.payment.create',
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

export function updatePaymentDraft(
  ctx: ServiceContext,
  id: string,
  input: PaymentData,
): Promise<Payment> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await locked(t, id);
    assertDraft(before.row);
    const prepared = await preparePayment(t, input, {
      savedSupplierId: before.row.supplierId,
      lock: false,
    });
    const changes: Record<string, unknown> = {
      ...(changedFields(headerOf(before.row), prepared.header) ?? {}),
    };
    const beforeLines = allocationValuesOf(before.allocations);
    if (JSON.stringify(beforeLines) !== JSON.stringify(prepared.allocations)) {
      changes.allocations = { from: beforeLines, to: prepared.allocations };
    }
    if (Object.keys(changes).length === 0) return toPayment(before.row, before.allocations);
    await updatePayment(t, id, prepared.header, ctx.scope.userId);
    await replaceAllocations(t, id, prepared.allocations);
    await writeAudit(t.tx, ctx.scope, {
      action: 'accounts.payment.update',
      entityType: ENTITY,
      entityId: id,
      changes,
    });
    return reread(t, id);
  });
}

export function deletePaymentDraft(ctx: ServiceContext, id: string): Promise<void> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await locked(t, id);
    assertDraft(before.row);
    await deletePayment(t, id);
    await writeAudit(t.tx, ctx.scope, {
      action: 'accounts.payment.delete',
      entityType: ENTITY,
      entityId: id,
      changes: {
        supplierId: { from: before.row.supplierId },
        amount: { from: before.row.amount },
      },
    });
  });
}

// ---------------------------------------------------------------------------------------------
// Post and cancel

export function postPayment(ctx: ServiceContext, id: string): Promise<Payment> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const payment = await locked(t, id);
    if (payment.row.status !== 'DRAFT') {
      throw new AppError(
        'not_allowed',
        `This payment is already ${STATUS_WORD[payment.row.status]}.`,
      );
    }
    // Re-checks the saved draft under locks (bills, and the supplier for the opening balance).
    const prepared = await preparePayment(t, dataOf(payment), {
      savedSupplierId: payment.row.supplierId,
      lock: true,
    });
    await applyToBills(t, prepared.allocations, 1n);
    const number = await nextDocumentNumber(t, 'payment', payment.row.documentDate);
    await markPaymentPosted(t, id, number, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: 'accounts.payment.post',
      entityType: ENTITY,
      entityId: id,
      changes: { status: { from: 'DRAFT', to: 'POSTED' }, number: { to: number } },
    });
    return reread(t, id);
  });
}

export function cancelPayment(ctx: ServiceContext, id: string): Promise<Payment> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const { row, allocations } = await locked(t, id);
    if (row.status === 'DRAFT') {
      throw new AppError(
        'not_allowed',
        'This payment is a draft. Delete it instead of cancelling.',
      );
    }
    if (row.status === 'CANCELLED') {
      throw new AppError('not_allowed', 'This payment is already cancelled.');
    }
    await applyToBills(t, allocationValuesOf(allocations), -1n);
    await markPaymentCancelled(t, id, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: 'accounts.payment.cancel',
      entityType: ENTITY,
      entityId: id,
      changes: { status: { from: 'POSTED', to: 'CANCELLED' }, number: { from: row.number } },
    });
    return reread(t, id);
  });
}
