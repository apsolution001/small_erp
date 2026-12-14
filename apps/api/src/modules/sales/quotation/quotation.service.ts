/**
 * Quotation business rules (contract `sales/quotation.ts`, life cycle `core/documents.ts`):
 * - every call runs in ONE tenant transaction (`withTenant`) with its audit row;
 * - DRAFT: created, edited (full input) and deleted freely; no number;
 * - POST: DRAFT → SENT, number `PPP-MMYY-NNNN` (`quotation`) from the document date;
 * - CANCEL: SENT → CANCELLED. A quotation never moves stock;
 * - customer, payment term and items must be ACTIVE records of the company when newly chosen;
 *   the ones already on the draft stay allowed (active-reference rule). The optional opportunity
 *   must be an opportunity of the company (any stage); its stage is never changed here;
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
import { AppError } from '../../../core/http/app-error.js';
import type { ListPage } from '../../../core/list/list-page.js';
import { nextDocumentNumber } from '../../../core/numbering/numbering.service.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { pgErrorOf, PG_CODES } from '../../../db/pg-errors.js';
import { findPaymentTermReference } from '../../masters/payment-term/payment-term.repo.js';
import {
  lineItemIssues,
  normalisePricedLine,
  pricedLineAudit,
  priceLines,
  referenceIssues,
  throwIssues,
  type PricedLineValues,
} from '../../documents/document-lines.js';
import {
  companyStateCode,
  customerCheck,
  findCustomerParty,
} from '../../documents/document-parties.js';
import {
  isoOrNull,
  requireDraftToChange,
  requireDraftToPost,
  requirePostedToCancel,
} from '../../documents/document-state.js';
import {
  allQuotations,
  deleteQuotationRow,
  findOpportunityReference,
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
  type QuotationLineRow,
  type QuotationListQuery,
} from './quotation.repo.js';

const ENTITY = 'quotation';
const LABEL = 'quotation';
const NOT_FOUND = 'This quotation was not found. It may have been deleted.';

export type QuotationValues = z.output<typeof quotationInputSchema>;
export type QuotationRow = Omit<Quotation, 'lines'>;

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
    opportunity:
      row.opportunityId === null || row.opportunityTitle === null
        ? null
        : { id: row.opportunityId, title: row.opportunityTitle },
    taxMode: taxModeSchema.parse(row.taxMode),
    taxableTotal: row.taxableTotal,
    cgstTotal: row.cgstTotal,
    sgstTotal: row.sgstTotal,
    igstTotal: row.igstTotal,
    grandTotal: row.grandTotal,
  };
}

export function toQuotation(
  row: QuotationHeaderRow,
  lines: readonly QuotationLineRow[],
): Quotation {
  return {
    ...toQuotationRow(row),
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
      qty: line.qty,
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

async function reload(t: TenantTx, id: string): Promise<Quotation> {
  const row = await findQuotation(t, id);
  if (!row) throw new Error(`Quotation ${id} vanished inside its own transaction`);
  return toQuotation(row, await findQuotationLines(t, id));
}

/** The fields an audit row compares (lines in a short text form). */
function auditSnapshot(header: QuotationHeaderValues, lines: readonly PricedLineValues[]) {
  return {
    customerId: header.customerId,
    documentDate: header.documentDate,
    validUntil: header.validUntil,
    paymentTermId: header.paymentTermId,
    opportunityId: header.opportunityId,
    notes: header.notes,
    lines: lines.map(pricedLineAudit),
    grandTotal: header.grandTotal,
  };
}

function savedLineValues(lines: readonly QuotationLineRow[]): PricedLineValues[] {
  return lines.map((line) => ({
    itemId: line.itemId,
    qty: line.qty,
    rate: line.rate,
    discountPct: line.discountPct,
    gstRate: Number(line.gstRate),
  }));
}

function savedSnapshot(row: QuotationHeaderRow, lines: readonly QuotationLineRow[]) {
  return auditSnapshot(row, savedLineValues(lines));
}

interface SavedDraft {
  customerId: string;
  paymentTermId: string | null;
  opportunityId: string | null;
  itemIds: ReadonlySet<string>;
}

/**
 * Validates a draft save against the database and computes every amount. One
 * `validation_failed` lists all bad fields (customer, payment term, opportunity, items, decimals).
 */
async function prepare(t: TenantTx, input: QuotationValues, saved: SavedDraft | null) {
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
    {
      path: 'opportunityId',
      label: 'Opportunity',
      id: input.opportunityId,
      savedId: saved?.opportunityId,
      load: (id) => findOpportunityReference(t, id),
    },
  ]);
  const lines = input.lines.map(normalisePricedLine);
  const checked = await lineItemIssues(t, lines, saved?.itemIds);
  throwIssues([...issues, ...checked.issues]);
  if (!customer) throw new Error('Customer passed its reference check but was not loaded');

  const taxMode = taxModeFor(await companyStateCode(t), customer.stateCode);
  const priced = priceLines(lines, taxMode);
  const header: QuotationHeaderValues = {
    customerId: input.customerId,
    documentDate: input.documentDate,
    validUntil: input.validUntil,
    paymentTermId: input.paymentTermId,
    opportunityId: input.opportunityId,
    notes: input.notes,
    taxMode,
    ...priced.totals,
  };
  return { header, lines: priced.lines };
}

/** A delete / line replace refused by a foreign key: another document points at this draft. */
async function removingDraft<T>(work: () => Promise<T>): Promise<T> {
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
    return toQuotation(row, await findQuotationLines(t, id));
  });
}

// ---------- draft writes ----------

export function createQuotation(ctx: ServiceContext, input: QuotationValues): Promise<Quotation> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const prepared = await prepare(t, input, null);
    const id = await insertQuotation(t, prepared.header, ctx.scope.userId);
    await replaceQuotationLines(t, id, prepared.lines);
    await audit(t, ctx, {
      action: 'sales.quotation.create',
      entityId: id,
      changes: createdFields(auditSnapshot(prepared.header, prepared.lines)),
    });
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
    requireDraftToChange(before.status, LABEL, 'edit');
    const beforeLines = await findQuotationLines(t, id);
    const prepared = await prepare(t, input, {
      customerId: before.customerId,
      paymentTermId: before.paymentTermId,
      opportunityId: before.opportunityId,
      itemIds: new Set(beforeLines.map((line) => line.itemId)),
    });
    const changes = changedFields(
      savedSnapshot(before, beforeLines),
      auditSnapshot(prepared.header, prepared.lines),
    );
    if (!changes) return toQuotation(before, beforeLines);
    await updateQuotationHeader(t, id, prepared.header, ctx.scope.userId);
    await removingDraft(() => replaceQuotationLines(t, id, prepared.lines));
    await audit(t, ctx, { action: 'sales.quotation.update', entityId: id, changes });
    return reload(t, id);
  });
}

export function deleteQuotation(ctx: ServiceContext, id: string): Promise<void> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    requireDraftToChange(before.status, LABEL, 'delete');
    const lines = await findQuotationLines(t, id);
    await removingDraft(() => deleteQuotationRow(t, id));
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
    const number = await nextDocumentNumber(t, 'quotation', before.documentDate);
    await markQuotationSent(t, id, number, ctx.scope.userId);
    await audit(t, ctx, {
      action: 'sales.quotation.post',
      entityId: id,
      changes: { number: { to: number }, status: { from: before.status, to: 'SENT' } },
    });
    return reload(t, id);
  });
}

export function cancelQuotation(ctx: ServiceContext, id: string): Promise<Quotation> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await existing(t, id);
    requirePostedToCancel(before.status, LABEL);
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
