/**
 * Sales invoice service: draft CRUD, post (INV number) and cancel. An invoice moves NO stock (the
 * goods left on their delivery challans). Posted invoices are what the customer owes: receipts
 * (accounts/receipt) settle them through `paid_amount`, and the party ledger / outstanding read
 * them. Rules: `sales-invoice.rules.ts`. Life cycle (`core/documents.ts`):
 *
 *   DRAFT     — create, edit (full input), delete; no number
 *   POSTED    — number `INV-MMYY-NNNN` from the document date; never edited
 *   CANCELLED — from POSTED only (a draft is deleted instead), and not while a receipt that is not
 *               cancelled settles it (`assertInvoiceHasNoReceipts`); its challan quantities can
 *               then be invoiced again
 *
 * Every action runs in ONE tenant transaction with its audit row; the invoice row is locked
 * (`FOR UPDATE`) first, so an edit, a post and a cancel of the same invoice queue instead of
 * racing. Another company's id is "not found" (404).
 */
import {
  billPaymentStatus,
  documentStatusSchema,
  paiseToMoney,
  taxModeSchema,
  toPaise,
  type SalesInvoice,
} from '@erp/shared';
import {
  changedFields,
  createdFields,
  writeAudit,
  type AuditEvent,
} from '../../../core/audit/audit.js';
import { AppError } from '../../../core/http/app-error.js';
import { EXPORT_BATCH_SIZE, type ListPage } from '../../../core/list/list-page.js';
import { nextDocumentNumber } from '../../../core/numbering/numbering.service.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { assertInvoiceHasNoReceipts } from '../../accounts/receipt/receipt-guards.js';
import { pricedLineAudit } from '../../documents/document-lines.js';
import { lineQuantities, lineUnitValuesOf } from '../../documents/line-units.js';
import {
  isoOrNull,
  requireDraftToChange,
  requireDraftToPost,
  requirePostedToCancel,
} from '../../documents/document-state.js';
import {
  allInvoices,
  deleteInvoiceRow,
  findInvoice,
  findInvoiceLines,
  insertInvoice,
  invoiceChallans,
  listInvoices,
  markInvoiceCancelled,
  markInvoicePosted,
  replaceInvoiceContent,
  updateInvoiceHeader,
  type ChallanLink,
  type InvoiceExportQuery,
  type InvoiceHeaderRow,
  type InvoiceHeaderValues,
  type InvoiceLineRow,
  type InvoiceListQuery,
} from './sales-invoice.repo.js';
import { assertInvoicePostable, prepareInvoice, type InvoiceData } from './sales-invoice.rules.js';

const ENTITY = 'salesInvoice';
const LABEL = 'sales invoice';
const NOT_FOUND = 'This sales invoice was not found. It may have been deleted.';

export type SalesInvoiceRow = Omit<SalesInvoice, 'lines'>;

/** An invoice row with its challan numbers (export). */
export interface InvoiceExportRow extends InvoiceHeaderRow {
  deliveryChallans: ChallanLink[];
}

// ---------- mapping ----------

function toInvoiceRow(row: InvoiceHeaderRow, challans: readonly ChallanLink[]): SalesInvoiceRow {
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
    salesOrder:
      row.salesOrderId === null
        ? null
        : { id: row.salesOrderId, number: row.salesOrderNumber ?? '' },
    deliveryChallans: [...challans],
    dueDate: row.dueDate,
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
    paidAmount: row.paidAmount,
    balance: paiseToMoney(toPaise(row.grandTotal) - toPaise(row.paidAmount)),
    paymentStatus: billPaymentStatus(row.grandTotal, row.paidAmount),
  };
}

function toInvoice(
  row: InvoiceHeaderRow,
  lines: readonly InvoiceLineRow[],
  challans: readonly ChallanLink[],
): SalesInvoice {
  return {
    ...toInvoiceRow(row, challans),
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
      deliveryChallanLineId: line.deliveryChallanLineId,
    })),
  };
}

// ---------- helpers ----------

interface LoadedInvoice {
  row: InvoiceHeaderRow;
  lines: InvoiceLineRow[];
  challans: ChallanLink[];
}

async function load(t: TenantTx, id: string, forUpdate = false): Promise<LoadedInvoice | null> {
  const row = await findInvoice(t, id, { forUpdate });
  if (!row) return null;
  const lines = await findInvoiceLines(t, id);
  const challans = (await invoiceChallans(t, [id])).get(id) ?? [];
  return { row, lines, challans };
}

async function locked(t: TenantTx, id: string): Promise<LoadedInvoice> {
  const invoice = await load(t, id, true);
  if (!invoice) throw new AppError('not_found', NOT_FOUND);
  return invoice;
}

async function reread(t: TenantTx, id: string): Promise<SalesInvoice> {
  const invoice = await load(t, id);
  if (!invoice) throw new Error(`Sales invoice ${id} vanished inside its own transaction`);
  return toInvoice(invoice.row, invoice.lines, invoice.challans);
}

/** The fields an audit row compares (lines in a short text form, with their challan line). */
function auditSnapshot(
  header: InvoiceHeaderValues,
  lines: readonly (Parameters<typeof pricedLineAudit>[0] & { deliveryChallanLineId: string })[],
  deliveryChallanIds: readonly string[],
) {
  return {
    customerId: header.customerId,
    salesOrderId: header.salesOrderId,
    documentDate: header.documentDate,
    dueDate: header.dueDate,
    paymentTermId: header.paymentTermId,
    notes: header.notes,
    deliveryChallanIds: [...deliveryChallanIds].sort(),
    lines: lines.map((line) => `${pricedLineAudit(line)} DC ${line.deliveryChallanLineId}`),
    taxMode: header.taxMode,
    grandTotal: header.grandTotal,
  };
}

function savedSnapshot(invoice: LoadedInvoice) {
  return auditSnapshot(
    invoice.row,
    invoice.lines.map((line) => ({
      itemId: line.itemId,
      ...lineUnitValuesOf(line),
      rate: line.rate,
      discountPct: line.discountPct,
      gstRate: Number(line.gstRate),
      deliveryChallanLineId: line.deliveryChallanLineId,
    })),
    invoice.challans.map((challan) => challan.id),
  );
}

function audit(t: TenantTx, ctx: ServiceContext, event: Omit<AuditEvent, 'entityType'>) {
  return writeAudit(t.tx, ctx.scope, { entityType: ENTITY, ...event });
}

// ---------- reads ----------

export function listInvoicePage(
  ctx: ServiceContext,
  query: InvoiceListQuery,
): Promise<ListPage<SalesInvoiceRow>> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const page = await listInvoices(t, query);
    const links = await invoiceChallans(
      t,
      page.items.map((row) => row.id),
    );
    return { ...page, items: page.items.map((row) => toInvoiceRow(row, links.get(row.id) ?? [])) };
  });
}

export async function getInvoice(ctx: ServiceContext, id: string): Promise<SalesInvoice> {
  const invoice = await withTenant(ctx.db, ctx.scope.companyId, (t) => load(t, id));
  if (!invoice) throw new AppError('not_found', NOT_FOUND);
  return toInvoice(invoice.row, invoice.lines, invoice.challans);
}

/** Every invoice of the current filters (all pages) with its challan numbers, audited as one export. */
export function exportInvoices(
  ctx: ServiceContext,
  query: InvoiceExportQuery,
): Promise<InvoiceExportRow[]> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const rows = await allInvoices(t, query);
    const result: InvoiceExportRow[] = [];
    for (let start = 0; start < rows.length; start += EXPORT_BATCH_SIZE) {
      const batch = rows.slice(start, start + EXPORT_BATCH_SIZE);
      const links = await invoiceChallans(
        t,
        batch.map((row) => row.id),
      );
      for (const row of batch) result.push({ ...row, deliveryChallans: links.get(row.id) ?? [] });
    }
    await audit(t, ctx, {
      action: 'sales.invoice.export',
      changes: {
        filters: {
          q: query.q ?? null,
          status: query.status ?? null,
          customerId: query.customerId ?? null,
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

// ---------- draft writes ----------

export function createInvoice(ctx: ServiceContext, input: InvoiceData): Promise<SalesInvoice> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const prepared = await prepareInvoice(t, input, null, null);
    const id = await insertInvoice(t, prepared.header, ctx.scope.userId);
    await replaceInvoiceContent(t, id, prepared.lines, prepared.deliveryChallanIds);
    await audit(t, ctx, {
      action: 'sales.invoice.create',
      entityId: id,
      changes: createdFields(
        auditSnapshot(prepared.header, prepared.lines, prepared.deliveryChallanIds),
      ),
    });
    return reread(t, id);
  });
}

export function updateInvoice(
  ctx: ServiceContext,
  id: string,
  input: InvoiceData,
): Promise<SalesInvoice> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await locked(t, id);
    requireDraftToChange(before.row.status, LABEL, 'edit');
    const prepared = await prepareInvoice(
      t,
      input,
      {
        customerId: before.row.customerId,
        paymentTermId: before.row.paymentTermId,
        lines: before.lines.map((line) => ({ ...line, sourceLineId: line.deliveryChallanLineId })),
      },
      id,
    );
    const changes = changedFields(
      savedSnapshot(before),
      auditSnapshot(prepared.header, prepared.lines, prepared.deliveryChallanIds),
    );
    if (!changes) return toInvoice(before.row, before.lines, before.challans);
    await updateInvoiceHeader(t, id, prepared.header, ctx.scope.userId);
    await replaceInvoiceContent(t, id, prepared.lines, prepared.deliveryChallanIds);
    await audit(t, ctx, { action: 'sales.invoice.update', entityId: id, changes });
    return reread(t, id);
  });
}

export function deleteInvoice(ctx: ServiceContext, id: string): Promise<void> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await locked(t, id);
    requireDraftToChange(before.row.status, LABEL, 'delete');
    await deleteInvoiceRow(t, id);
    await audit(t, ctx, {
      action: 'sales.invoice.delete',
      entityId: id,
      changes: { deleted: savedSnapshot(before) },
    });
  });
}

// ---------- post / cancel ----------

export function postInvoice(ctx: ServiceContext, id: string): Promise<SalesInvoice> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const { row, lines, challans } = await locked(t, id);
    requireDraftToPost(row.status, LABEL);
    await assertInvoicePostable(
      t,
      row,
      lines.map((line) => ({
        path: `lines.${String(line.lineNo - 1)}`,
        itemId: line.itemId,
        qty: line.qty,
        deliveryChallanLineId: line.deliveryChallanLineId,
        code: line.itemCode,
        uomCode: line.uomCode,
      })),
      challans.map((challan) => challan.id),
    );
    const number = await nextDocumentNumber(t, 'salesInvoice', row.documentDate);
    await markInvoicePosted(t, id, number, ctx.scope.userId);
    await audit(t, ctx, {
      action: 'sales.invoice.post',
      entityId: id,
      changes: { status: { from: 'DRAFT', to: 'POSTED' }, number: { to: number } },
    });
    return reread(t, id);
  });
}

export function cancelInvoice(ctx: ServiceContext, id: string): Promise<SalesInvoice> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const { row } = await locked(t, id);
    requirePostedToCancel(row.status, LABEL);
    await assertInvoiceHasNoReceipts(t, id);
    await markInvoiceCancelled(t, id, ctx.scope.userId);
    await audit(t, ctx, {
      action: 'sales.invoice.cancel',
      entityId: id,
      changes: { status: { from: 'POSTED', to: 'CANCELLED' }, number: { from: row.number } },
    });
    return reread(t, id);
  });
}
