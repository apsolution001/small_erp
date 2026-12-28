/**
 * Line rules every business document shares (purchase, sales):
 * - each line's item is an item of the company, ACTIVE when newly chosen (an item already on the
 *   saved draft stays allowed: active-reference rule);
 * - a line may be entered in the item's main or second unit; its quantity uses no more decimals than
 *   that unit and the main unit allow (`line-units.ts`);
 * - priced lines (PO, bill, quotation, sales order, invoice) get their amounts and the document
 *   totals from `core/gst.ts` on the SERVER, as entered quantity × rate (the rate is per the unit
 *   entered); the browser's amounts are never read.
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
import { lockItemsAndUnits } from '../../core/masters/item-unit-lock.js';
import type { TenantTx } from '../../core/tenant/with-tenant.js';
import { secondUnitJoin, secondUoms } from '../masters/item/item.repo.js';
import { toScale } from '../masters/item/item.service.js';
import {
  lineUnitAudit,
  lineUnitValuesOf,
  resolveLineUnits,
  type ItemUnits,
  type LineUnitValues,
  type SavedUnitLine,
  type UnitLine,
  type UnitReferences,
} from './line-units.js';
import { loadSourceUnits } from './line-units.repo.js';

/** Database scale of money and percents: `numeric(…,2)`. */
export const MONEY_SCALE = 2;

/** An item as a document line shows it (contract `documentItemRefSchema` + its units, status). */
export interface DocumentItem extends ItemUnits {
  id: string;
  name: string;
  isActive: boolean;
  isSales: boolean;
  isPurchase: boolean;
}

/**
 * Items of the company by id (whatever their status), with their units. Unknown ids are absent.
 * For document SAVES only: the items and their main units stay locked until the transaction ends, so
 * the unit the quantities are worked out in can't change before the lines are stored
 * (`item-unit-lock.ts`).
 */
export async function loadDocumentItems(
  t: TenantTx,
  ids: readonly string[],
): Promise<Map<string, DocumentItem>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  await lockItemsAndUnits(t, unique);
  const rows = await t.tx
    .select({
      id: items.id,
      code: items.code,
      name: items.name,
      uomId: uoms.id,
      uomCode: uoms.code,
      uomDecimals: uoms.decimals,
      secondUom: { id: secondUoms.id, code: secondUoms.code, decimals: secondUoms.decimals },
      secondUomFactor: items.secondUomFactor,
      isActive: items.isActive,
      isSales: items.isSales,
      isPurchase: items.isPurchase,
    })
    .from(items)
    .innerJoin(uoms, and(eq(uoms.id, items.uomId), eq(uoms.companyId, t.companyId)))
    .leftJoin(secondUoms, secondUnitJoin(t))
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

/** The "active reference" check of each line's item (`lines.<i>.itemId`). */
export function lineItemChecks(
  lines: readonly { itemId: string }[],
  found: ReadonlyMap<string, DocumentItem>,
  savedItemIds: ReadonlySet<string>,
): ReferenceCheck[] {
  return lines.map((line, index) => ({
    path: `lines.${String(index)}.itemId`,
    label: 'Item',
    id: line.itemId,
    savedId: savedItemIds.has(line.itemId) ? line.itemId : undefined,
    load: (id) => {
      const item = found.get(id);
      return Promise.resolve(item ? { isActive: item.isActive, display: item.code } : null);
    },
  }));
}

/**
 * Loads the lines' items and checks them (`lines.<i>.itemId`: not found / inactive), and works out
 * every line's stored quantities from the unit entered (`lines.<i>.uomId`, `lines.<i>.qty`:
 * `line-units.ts`). `saved` are the lines of the document being edited: their items are allowed even
 * if deactivated since, and their units keep their factor.
 */
export async function documentLineIssues(
  t: TenantTx,
  lines: readonly UnitLine[],
  options: Pick<UnitReferences, 'saved' | 'sources'> = {},
): Promise<{ items: Map<string, DocumentItem>; units: LineUnitValues[]; issues: FieldIssue[] }> {
  const items = await loadDocumentItems(
    t,
    lines.map((line) => line.itemId),
  );
  const savedItemIds = new Set(options.saved?.map((line) => line.itemId));
  const itemIssues = await referenceIssues(lineItemChecks(lines, items, savedItemIds));
  const { units, issues } = resolveLineUnits(lines, { ...options, items });
  return { items, units, issues: [...itemIssues, ...issues] };
}

/**
 * The stored quantities of return lines, which name a source line instead of an item: the item is
 * the source line's. A line whose source is unknown is in `refused` without an issue (the return's
 * own rule reports it).
 */
export async function returnLineUnits(
  t: TenantTx,
  sourceTable: Parameters<typeof loadSourceUnits>[1],
  lines: readonly (Omit<UnitLine, 'itemId' | 'sourceLineId'> & { sourceLineId: string })[],
  saved: readonly SavedUnitLine[],
) {
  const sources = await loadSourceUnits(
    t,
    sourceTable,
    lines.map((line) => line.sourceLineId),
  );
  const items = await loadDocumentItems(
    t,
    [...sources.values()].map((source) => source.itemId),
  );
  const unitLines = lines.map((line) => ({
    ...line,
    itemId: sources.get(line.sourceLineId)?.itemId ?? '',
  }));
  return resolveLineUnits(unitLines, { items, sources, saved });
}

/**
 * `issues` without a second message about the quantity of a line that `lineIssues` already refuses
 * for its unit or quantity: such a line has no main-unit quantity to compare with what is pending.
 */
export function withoutRefusedQuantities(
  issues: readonly FieldIssue[],
  lineIssues: readonly FieldIssue[],
): FieldIssue[] {
  const refused = new Set(lineIssues.map((issue) => issue.path.replace(/\.uomId$/, '.qty')));
  return issues.filter((issue) => !(issue.path.endsWith('.qty') && refused.has(issue.path)));
}

/** Pairs each input line with its stored quantities (both in input order). */
export function unitOf(units: readonly LineUnitValues[], index: number): LineUnitValues {
  const unit = units[index];
  if (!unit) throw new Error('Line units out of step with the input lines');
  return unit;
}

// ---------- priced lines (PO, bill, quotation, sales order, invoice) ----------

/** A priced line as stored: decimals in canonical text, GST rate as a number. */
export interface PricedLineValues extends LineUnitValues {
  itemId: string;
  /** Per the unit entered. */
  rate: string;
  discountPct: string;
  gstRate: number;
}

export type PricedLine = PricedLineValues & GstLineAmounts;

/**
 * An input line with its stored quantities (`documentLineIssues`), in the canonical text form the
 * columns store ("120.5" → "120.50").
 */
export function normalisePricedLine(
  line: Pick<PricedLineValues, 'itemId' | 'rate' | 'discountPct' | 'gstRate'>,
  unit: LineUnitValues,
): PricedLineValues {
  return {
    itemId: line.itemId,
    ...lineUnitValuesOf(unit),
    rate: toScale(line.rate, MONEY_SCALE),
    discountPct: toScale(line.discountPct, MONEY_SCALE),
    gstRate: line.gstRate,
  };
}

/** Every line's amounts (entered quantity × rate) and the document totals (sums of the rounded line amounts). */
export function priceLines(
  lines: readonly PricedLineValues[],
  mode: TaxMode,
): { lines: PricedLine[]; totals: GstTotals } {
  const computed = computeGstDocument(
    lines.map((line) => ({ ...line, qty: line.enteredQty })),
    mode,
  );
  return {
    lines: lines.map((line, index) => {
      const amounts = computed.lines[index];
      if (!amounts) throw new Error('GST calculation returned fewer lines than it was given');
      return { ...line, ...amounts };
    }),
    totals: computed.totals,
  };
}

/** One line in a short, stable text form for audit rows (`<itemId> 2.000 <uomId> x12.000 @ …`). */
export function pricedLineAudit(line: PricedLineValues): string {
  return `${line.itemId} ${lineUnitAudit(line)} @ ${line.rate} -${line.discountPct}% GST ${String(line.gstRate)}%`;
}
