/**
 * Line rules every business document shares (purchase, sales):
 * - each line's item is an item of the company, ACTIVE when newly chosen (an item already on the
 *   saved draft stays allowed: active-reference rule);
 * - a quantity uses no more decimals than the item's unit allows (same wording as the Item API:
 *   "NOS allows no decimals.");
 * - priced lines (PO, bill, quotation, sales order, invoice) get their amounts and the document totals from `core/gst.ts` on the
 *   SERVER; the browser's amounts are never read.
 *
 * Checks return `FieldIssue`s instead of throwing, so a service can report every bad field of a
 * form in ONE `validation_failed` (`throwIssues`).
 */
import { computeGstDocument, type GstLineAmounts, type GstTotals, type TaxMode } from '@erp/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { items, uoms } from '../../db/schema/index.js';
import { fieldErrors, isAppError, type FieldIssue } from '../../core/http/app-error.js';
import {
  assertActiveReferences,
  type ReferenceCheck,
} from '../../core/masters/active-reference.js';
import type { TenantTx } from '../../core/tenant/with-tenant.js';
import { decimalsMessage, toScale, usedDecimals } from '../masters/item/item.service.js';

/** Database scales: quantities `numeric(15,3)`, money and percents `(…,2)`. */
export const QTY_SCALE = 3;
export const MONEY_SCALE = 2;

/** An item as a document line shows it (contract `documentItemRefSchema` + status). */
export interface DocumentItem {
  id: string;
  code: string;
  name: string;
  uomCode: string;
  uomDecimals: number;
  isActive: boolean;
}

/** Items of the company by id (whatever their status), with their unit. Unknown ids are absent. */
export async function loadDocumentItems(
  t: TenantTx,
  ids: readonly string[],
): Promise<Map<string, DocumentItem>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const rows = await t.tx
    .select({
      id: items.id,
      code: items.code,
      name: items.name,
      uomCode: uoms.code,
      uomDecimals: uoms.decimals,
      isActive: items.isActive,
    })
    .from(items)
    .innerJoin(uoms, and(eq(uoms.id, items.uomId), eq(uoms.companyId, t.companyId)))
    .where(and(eq(items.companyId, t.companyId), inArray(items.id, unique)));
  return new Map(rows.map((row) => [row.id, row]));
}

/** The field issues of a `validation_failed` AppError; any other error is re-thrown. */
function issuesOf(error: unknown): FieldIssue[] {
  if (isAppError(error) && error.code === 'validation_failed') {
    const fields = error.details?.fields;
    if (Array.isArray(fields)) return fields as FieldIssue[];
  }
  throw error;
}

/** `assertActiveReferences`, returning its issues instead of throwing them. */
export async function referenceIssues(checks: readonly ReferenceCheck[]): Promise<FieldIssue[]> {
  try {
    await assertActiveReferences(checks);
    return [];
  } catch (error) {
    return issuesOf(error);
  }
}

/** Throws ONE `validation_failed` listing every issue (nothing to report → returns). */
export function throwIssues(issues: readonly FieldIssue[]): void {
  if (issues.length > 0) throw fieldErrors(issues);
}

export interface QtyLine {
  itemId: string;
  qty: string;
}

/**
 * Loads the lines' items and checks them (`lines.<i>.itemId`: not found / inactive;
 * `lines.<i>.qty`: too many decimals for the unit). `savedItemIds` are the items already on the
 * draft being edited (allowed even if deactivated since).
 */
export async function lineItemIssues(
  t: TenantTx,
  lines: readonly QtyLine[],
  savedItemIds: ReadonlySet<string> = new Set(),
): Promise<{ items: Map<string, DocumentItem>; issues: FieldIssue[] }> {
  const found = await loadDocumentItems(
    t,
    lines.map((line) => line.itemId),
  );
  const issues = await referenceIssues(
    lines.map((line, index) => ({
      path: `lines.${String(index)}.itemId`,
      label: 'Item',
      id: line.itemId,
      savedId: savedItemIds.has(line.itemId) ? line.itemId : undefined,
      load: (id: string) => {
        const item = found.get(id);
        return Promise.resolve(item ? { isActive: item.isActive, display: item.code } : null);
      },
    })),
  );
  lines.forEach((line, index) => {
    const item = found.get(line.itemId);
    if (item && usedDecimals(line.qty) > item.uomDecimals) {
      issues.push({
        path: `lines.${String(index)}.qty`,
        code: 'too_many_decimals',
        message: decimalsMessage(item.uomCode, item.uomDecimals),
      });
    }
  });
  return { items: found, issues };
}

// ---------- priced lines (PO, bill, quotation, sales order, invoice) ----------

/** A priced line as stored: decimals in canonical text, GST rate as a number. */
export interface PricedLineValues {
  itemId: string;
  qty: string;
  rate: string;
  discountPct: string;
  gstRate: number;
}

export type PricedLine = PricedLineValues & GstLineAmounts;

/** Canonical text form ("10" → "10.000", "120.5" → "120.50"), as the columns store it. */
export function normalisePricedLine(line: PricedLineValues): PricedLineValues {
  return {
    itemId: line.itemId,
    qty: toScale(line.qty, QTY_SCALE),
    rate: toScale(line.rate, MONEY_SCALE),
    discountPct: toScale(line.discountPct, MONEY_SCALE),
    gstRate: line.gstRate,
  };
}

/** Every line's amounts and the document totals (sums of the rounded line amounts). */
export function priceLines(
  lines: readonly PricedLineValues[],
  mode: TaxMode,
): { lines: PricedLine[]; totals: GstTotals } {
  const computed = computeGstDocument(lines, mode);
  return {
    lines: lines.map((line, index) => {
      const amounts = computed.lines[index];
      if (!amounts) throw new Error('GST calculation returned fewer lines than it was given');
      return { ...line, ...amounts };
    }),
    totals: computed.totals,
  };
}

/** One line in a short, stable text form for audit rows (`<itemId> 10.000 @ 120.50 -0.00% GST 18%`). */
export function pricedLineAudit(line: PricedLineValues): string {
  return `${line.itemId} ${line.qty} @ ${line.rate} -${line.discountPct}% GST ${String(line.gstRate)}%`;
}
