/**
 * Quotation business rules (contract `sales/quotation.ts`, life cycle `core/documents.ts`):
 * - every call runs in ONE tenant transaction (`withTenant`) with its audit row;
 * - DRAFT: created, edited (full input) and deleted freely; no number;
 * - POST: DRAFT → SENT, number `PPP-MMYY-NNNN` (`quotation`) from the document date;
 * - posting not required (`settings/company/sales-posting.repo.ts`, read inside the transaction):
 *   creating a quotation, or saving an older draft (even unchanged), posts it in the same
 *   transaction. Such a save writes ONE audit row holding the new number and status too (rows of
 *   one transaction share their time, so two would have no order). A SENT quotation may then be
 *   edited while no sales order refers to it (`quotation-editable.ts`), keeping its number, status
 *   and month;
 * - CANCEL: SENT → CANCELLED, refused while a sales order made from it is not cancelled (owner,
 *   2026-12-23). A quotation never moves stock;
 * - customer, payment term and items must be ACTIVE records of the company when newly chosen;
 *   the ones already on the draft stay allowed (active-reference rule). The optional CRM lead
 *   (deal) must be a lead of the company (any stage) that is for the SAME customer, checked when
 *   the lead or the customer changes (`customer_mismatch` on `leadId`);
 * - a save that newly links a lead moves that lead forward to the company's quotation
 *   stage (`crm/lead/lead-quotation-stage.ts`), in the same transaction. Post, cancel and delete
 *   never change the lead's stage;
 * - line amounts and totals are computed HERE (`core/gst.ts`, split by the company's state and the
 *   customer's BILLING state); the client's amounts are never trusted;
 * - another company's id is simply "not found" (404).
 */
import {
  QUOTATION_STATUSES,
  type quotationInputSchema,
  quotationStatusSchema,
  taxModeFor,
  taxModeSchema,
  type Quotation,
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
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { pgErrorOf, PG_CODES } from '../../../db/pg-errors.js';
import { moveLeadToQuotationStage } from '../../crm/lead/lead-quotation-stage.js';
import { findPaymentTermReference } from '../../masters/payment-term/payment-term.repo.js';
import { findSalesPosting } from '../../settings/company/sales-posting.repo.js';
import {
  documentLineIssues,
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
  lineUnitValuesOf,
  type SavedUnitLine,
} from '../../documents/line-units.js';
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
import { activeOrderOf, quotationEditRefusal, type QuotationOrder } from './quotation-editable.js';
import {
  allQuotations,
  deleteQuotationRow,
  findOrdersOfQuotation,
  findQuotationLeadReference,
  findQuotation,
  findQuotationLines,
  insertQuotation,
  listQuotations,
  markQuotationCancelled,
  markQuotationSent,
  replaceQuotationLines,
  updateQuotationHeader,
  type QuotationExportQuery,
  type QuotationHeaderRow,
  type QuotationHeaderValues,
  type QuotationLeadReference,
  type QuotationLineRow,
  type QuotationListQuery,
} from './quotation.repo.js';

const ENTITY = 'quotation';
const LABEL = 'quotation';
const NOT_FOUND = 'This quotation was not found. It may have been deleted.';

export type QuotationValues = z.output<typeof quotationInputSchema>;
export type QuotationRow = Omit<Quotation, 'lines' | 'salesOrder' | 'editable'>;

// ---------- mapping ----------

export function quotationStatusLabel(status: string): string {
  const parsed = quotationStatusSchema.safeParse(status);
  return parsed.success ? QUOTATION_STATUSES[parsed.data] : status;
}

export function toQuotationRow(row: QuotationHeaderRow): QuotationRow {
  return {
    id: row.id,
    number: row.number,
    documentDate: row.documentDate,
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    postedAt: isoOrNull(row.postedAt),
    cancelledAt: isoOrNull(row.cancelledAt),
    status: quotationStatusSchema.parse(row.status),
    customer: {
      id: row.customerId,
      code: row.customerCode,
      name: row.customerName,
      stateCode: row.customerStateCode,
    },
    validUntil: row.validUntil,
    paymentTerm:
      row.paymentTermId === null || row.paymentTermName === null
        ? null
        : { id: row.paymentTermId, name: row.paymentTermName },
    lead:
      row.leadId === null || row.leadPersonName === null
        ? null
        : { id: row.leadId, title: row.leadTitle, personName: row.leadPersonName },
    taxMode: taxModeSchema.parse(row.taxMode),
    taxableTotal: row.taxableTotal,
    cgstTotal: row.cgstTotal,
    sgstTotal: row.sgstTotal,
    igstTotal: row.igstTotal,
    grandTotal: row.grandTotal,
  };
}

function toQuotation(
  row: QuotationHeaderRow,
  lines: readonly QuotationLineRow[],
  orders: readonly QuotationOrder[],
  editable: boolean,
): Quotation {
  return {
    ...toQuotationRow(row),
    salesOrder: activeOrderOf(orders),
    editable,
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
    })),
  };
}

// ---------- helpers ----------

async function existing(t: TenantTx, id: string): Promise<QuotationHeaderRow> {
  const row = await findQuotation(t, id, { forUpdate: true });
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return row;
}

async function postingRequired(t: TenantTx): Promise<boolean> {
  return (await findSalesPosting(t)).quotationPostingRequired;
}

/** The detail answer of a header: its lines, its sales order and whether it may be edited. */
async function detail(t: TenantTx, row: QuotationHeaderRow): Promise<Quotation> {
  const lines = await findQuotationLines(t, row.id);
  const orders = await findOrdersOfQuotation(t, row.id);
  const refusal = quotationEditRefusal(row.status, orders, await postingRequired(t));
  return toQuotation(row, lines, orders, refusal === null);
}

async function reload(t: TenantTx, id: string): Promise<Quotation> {
  const row = await findQuotation(t, id);
  if (!row) throw new Error(`Quotation ${id} vanished inside its own transaction`);
  return detail(t, row);
}

/** The fields an audit row compares (lines in a short text form). */
function auditSnapshot(header: QuotationHeaderValues, lines: readonly PricedLineValues[]) {
  return {
    customerId: header.customerId,
    documentDate: header.documentDate,
    validUntil: header.validUntil,
    paymentTermId: header.paymentTermId,
    leadId: header.leadId,
    notes: header.notes,
    lines: lines.map(pricedLineAudit),
    grandTotal: header.grandTotal,
  };
}

function savedLineValues(lines: readonly QuotationLineRow[]): PricedLineValues[] {
  return lines.map((line) => ({
    itemId: line.itemId,
    ...lineUnitValuesOf(line),
    rate: line.rate,
    discountPct: line.discountPct,
    gstRate: Number(line.gstRate),
  }));
}

function savedSnapshot(row: QuotationHeaderRow, lines: readonly QuotationLineRow[]) {
  return auditSnapshot(row, savedLineValues(lines));
}

/** What the quotation being edited already holds. */
interface SavedQuotation {
  number: string | null;
  documentDate: string;
  customerId: string;
  paymentTermId: string | null;
  leadId: string | null;
  lines: readonly SavedUnitLine[];
}

function savedValues(row: QuotationHeaderRow, lines: readonly QuotationLineRow[]): SavedQuotation {
  return {
    number: row.number,
    documentDate: row.documentDate,
    customerId: row.customerId,
    paymentTermId: row.paymentTermId,
    leadId: row.leadId,
    lines,
  };
}

/**
 * The lead a save must check: newly chosen, or kept while the customer changed. Null when there is
 * nothing to check (no lead, or the saved lead and customer unchanged) or it is not found.
 */
async function leadToCheck(
  t: TenantTx,
  input: QuotationValues,
  saved: SavedQuotation | null,
): Promise<QuotationLeadReference | null> {
  if (input.leadId === null) return null;
  if (input.leadId === saved?.leadId && input.customerId === saved.customerId) return null;
  return findQuotationLeadReference(t, input.leadId);
}

/** A quotation's lead must be for the quotation's customer. */
function leadCustomerIssues(lead: QuotationLeadReference | null, customerId: string): FieldIssue[] {
  if (!lead || lead.customerId === customerId) return [];
  const message =
    lead.customerId === null
      ? 'This lead has no customer yet. Convert it to a customer first, then choose it here.'
      : `This lead is for customer ${lead.customerCode ?? ''}. Choose a lead of this quotation's customer, or change the customer.`;
  return [{ path: 'leadId', code: 'customer_mismatch', message }];
}

/**
 * Validates a save against the database and computes every amount. One `validation_failed` lists
 * all bad fields (customer, payment term, lead, month of a posted date, items, units, decimals).
 */
async function prepare(t: TenantTx, input: QuotationValues, saved: SavedQuotation | null) {
  const customer = await findCustomerParty(t, input.customerId);
  const lead = await leadToCheck(t, input, saved);
  const issues = await referenceIssues([
    customerCheck(customer, input.customerId, saved?.customerId),
    {
      path: 'paymentTermId',
      label: 'Payment term',
      id: input.paymentTermId,
      savedId: saved?.paymentTermId,
      load: (id) => findPaymentTermReference(t, id),
    },
    {
      path: 'leadId',
      label: 'Lead',
      id: input.leadId,
      savedId: saved?.leadId,
      load: () => Promise.resolve(lead),
    },
  ]);
  const checked = await documentLineIssues(t, input.lines, { saved: saved?.lines });
  // An unknown customer is already an error of its own; the lead is compared with a real one.
  const mismatch = customer ? leadCustomerIssues(lead, customer.id) : [];
  const dateIssues = postedDateIssues(saved, input.documentDate);
  throwIssues([...issues, ...dateIssues, ...mismatch, ...checked.issues]);
  if (!customer) throw new Error('Customer passed its reference check but was not loaded');

  const taxMode = taxModeFor(await companyStateCode(t), customer.stateCode);
  const lines = input.lines.map((line, i) => normalisePricedLine(line, unitOf(checked.units, i)));
  const priced = priceLines(lines, taxMode);
  const header: QuotationHeaderValues = {
    customerId: input.customerId,
    documentDate: input.documentDate,
    validUntil: input.validUntil,
    paymentTermId: input.paymentTermId,
    leadId: input.leadId,
    notes: input.notes,
    taxMode,
    ...priced.totals,
  };
  return { header, lines: priced.lines };
}

/** A delete / line replace refused by a foreign key: another document points at it. */
async function removing<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (pgErrorOf(error)?.code === PG_CODES.foreignKeyViolation) {
      throw new AppError(
        'not_allowed',
        'Another document refers to this quotation, so it cannot be changed or deleted.',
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
 * DRAFT → SENT with the next number of the document date's month. Returns the audit changes, for
 * the caller's own audit row (`from` is absent when the quotation is created as SENT).
 */
async function send(
  t: TenantTx,
  ctx: ServiceContext,
  id: string,
  documentDate: string,
  from?: string,
) {
  const number = await nextDocumentNumber(t, 'quotation', documentDate);
  await markQuotationSent(t, id, number, ctx.scope.userId);
  const status = from === undefined ? { to: 'SENT' } : { from, to: 'SENT' };
  return { number: { to: number }, status };
}

// ---------- reads ----------

export async function listQuotationPage(
  ctx: ServiceContext,
  query: QuotationListQuery,
): Promise<ListPage<QuotationRow>> {
  const page = await withTenant(ctx.db, ctx.scope.companyId, (t) => listQuotations(t, query));
  return { ...page, items: page.items.map(toQuotationRow) };
}

export async function getQuotation(ctx: ServiceContext, id: string): Promise<Quotation> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const row = await findQuotation(t, id);
    if (!row) throw new AppError('not_found', NOT_FOUND);
    return detail(t, row);
  });
}

// ---------- create / edit / delete ----------

export function createQuotation(ctx: ServiceContext, input: QuotationValues): Promise<Quotation> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const prepared = await prepare(t, input, null);
    const id = await insertQuotation(t, prepared.header, ctx.scope.userId);
    await replaceQuotationLines(t, id, prepared.lines);
    const { documentDate, leadId } = prepared.header;
    const sent = (await postingRequired(t)) ? {} : await send(t, ctx, id, documentDate);
    await audit(t, ctx, {
      action: 'sales.quotation.create',
      entityId: id,
      changes: { ...createdFields(auditSnapshot(prepared.header, prepared.lines)), ...sent },
    });
    if (leadId !== null) await moveLeadToQuotationStage(t, ctx.scope, leadId);
    return reload(t, id);
  });
}

export function updateQuotation(
  ctx: ServiceContext,
  id: string,
  input: QuotationValues,
): Promise<Quotation> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    const required = await postingRequired(t);
    const orders = await findOrdersOfQuotation(t, id);
    const refusal = quotationEditRefusal(before.status, orders, required);
    if (refusal !== null) throw new AppError('not_allowed', refusal);

    const beforeLines = await findQuotationLines(t, id);
    const prepared = await prepare(t, input, savedValues(before, beforeLines));
    const changes = changedFields(
      savedSnapshot(before, beforeLines),
      auditSnapshot(prepared.header, prepared.lines),
    );
    // Posting not required: saving an older draft posts it, even when no field changed.
    const posts = before.status === DRAFT && !required;
    if (!changes && !posts) return reload(t, id);
    if (changes) {
      await updateQuotationHeader(t, id, prepared.header, ctx.scope.userId);
      await removing(() => replaceQuotationLines(t, id, prepared.lines));
    }
    const { documentDate } = prepared.header;
    const sent = posts ? await send(t, ctx, id, documentDate, before.status) : {};
    await audit(t, ctx, {
      action: changes ? 'sales.quotation.update' : 'sales.quotation.post',
      entityId: id,
      changes: { ...changes, ...sent },
    });
    const { leadId } = prepared.header;
    if (leadId !== null && leadId !== before.leadId) {
      await moveLeadToQuotationStage(t, ctx.scope, leadId);
    }
    return reload(t, id);
  });
}

export function deleteQuotation(ctx: ServiceContext, id: string): Promise<void> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    requireDraftToChange(before.status, LABEL, 'delete');
    const lines = await findQuotationLines(t, id);
    await removing(() => deleteQuotationRow(t, id));
    await audit(t, ctx, {
      action: 'sales.quotation.delete',
      entityId: id,
      changes: { deleted: savedSnapshot(before, lines) },
    });
  });
}

// ---------- post / cancel ----------

export function postQuotation(ctx: ServiceContext, id: string): Promise<Quotation> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    requireDraftToPost(before.status, LABEL);
    const changes = await send(t, ctx, id, before.documentDate, before.status);
    await audit(t, ctx, { action: 'sales.quotation.post', entityId: id, changes });
    return reload(t, id);
  });
}

/** A quotation with a live sales order stays: that order could not be saved or posted without it. */
async function requireNoLiveOrder(t: TenantTx, row: QuotationHeaderRow): Promise<void> {
  const order = (await findOrdersOfQuotation(t, row.id)).find((o) => o.status !== 'CANCELLED');
  if (!order) return;
  const first =
    order.number === null
      ? 'a draft sales order. Delete that draft first.'
      : order.status === 'CONFIRMED'
        ? `sales order ${order.number}. Cancel that order first.`
        : `sales order ${order.number}, and goods were already delivered against it.`;
  throw new AppError(
    'not_allowed',
    `Quotation ${row.number ?? ''} can't be cancelled because it has ${first}`,
  );
}

export function cancelQuotation(ctx: ServiceContext, id: string): Promise<Quotation> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    requirePostedToCancel(before.status, LABEL);
    await requireNoLiveOrder(t, before);
    await markQuotationCancelled(t, id, ctx.scope.userId);
    await audit(t, ctx, {
      action: 'sales.quotation.cancel',
      entityId: id,
      changes: { status: { from: before.status, to: 'CANCELLED' } },
    });
    return reload(t, id);
  });
}

// ---------- export ----------

export function exportQuotations(
  ctx: ServiceContext,
  query: QuotationExportQuery,
): Promise<QuotationHeaderRow[]> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const rows = await allQuotations(t, query);
    await audit(t, ctx, {
      action: 'sales.quotation.export',
      changes: {
        filters: {
          q: query.q ?? null,
          status: query.status ?? null,
          customerId: query.customerId ?? null,
          leadId: query.leadId ?? null,
          availableForOrder: query.availableForOrder ?? null,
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
