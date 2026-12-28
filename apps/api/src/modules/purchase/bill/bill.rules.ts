/**
 * Purchase bill business rules (contract `purchase/purchase.ts`, owner decisions 2026-12-09):
 *
 * - supplier, payment term and items follow the active-reference rule (a newly picked one must be
 *   active and of this company; the one already saved on the draft stays allowed);
 * - purchase order (optional): of this company, same supplier, sent (not a draft, not cancelled);
 * - GRNs: of this company, same supplier, POSTED (a cancelled or draft GRN cannot be billed);
 *   the same GRN listed twice counts once;
 * - each line's optional `goodsReceiptLineId` must be a line of one of the bill's GRNs, for the
 *   same item; a GRN line can't be billed beyond received − returned (POSTED purchase returns) −
 *   billed on other POSTED bills (checked on every save, and again at post time under a row lock).
 *   A return posted after the bill leaves the bill as it is;
 * - a line is entered in the item's main or second unit (`documents/line-units.ts`); the rate is per
 *   that unit, the billed-qty limit counts the main-unit quantity;
 * - `supplierBillNo` is unique per supplier among bills that are not cancelled (any case);
 * - due date: as entered, else supplier bill date + payment term days, else none;
 * - every amount is computed here (`priceLines`), by the company's and supplier's states.
 */
import { taxModeFor, type purchaseBillInputSchema, type TaxMode } from '@erp/shared';
import type { z } from 'zod';
import { fieldErrors, type FieldIssue } from '../../../core/http/app-error.js';
import {
  assertActiveReferences,
  type ReferenceCheck,
} from '../../../core/masters/active-reference.js';
import { milliToDisplay, numericToMilli } from '../../../core/stock/quantity.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { goodsReceiptLines } from '../../../db/schema/index.js';
import {
  lineItemChecks,
  loadDocumentItems,
  normalisePricedLine,
  priceLines,
  unitOf,
  type DocumentItem,
} from '../../documents/document-lines.js';
import {
  resolveLineUnits,
  type LineUnitValues,
  type SavedUnitLine,
} from '../../documents/line-units.js';
import { loadSourceUnits } from '../../documents/line-units.repo.js';
import { toScale } from '../../masters/item/item.service.js';
import {
  billedQtyByGoodsReceiptLine,
  companyStateCode,
  findGoodsReceiptLineRefs,
  findGoodsReceiptRefs,
  findPaymentTermRef,
  findPurchaseOrderRef,
  findSupplierRef,
  lockSupplierBillNo,
  supplierBillNoTaken,
  type GoodsReceiptRef,
} from './bill-references.repo.js';
import type { BillHeaderValues, BillLineValues } from './bill.repo.js';

/** A parsed (validated) bill body. */
export type BillData = z.output<typeof purchaseBillInputSchema>;

export interface PreparedBill {
  header: BillHeaderValues;
  lines: BillLineValues[];
  /** Distinct, in the order entered. */
  goodsReceiptIds: string[];
}

/** What the draft being edited already holds (allowed even if inactive since). */
export interface SavedReferences {
  supplierId: string;
  paymentTermId: string | null;
  lines: readonly SavedUnitLine[];
}

/** A line as the billed-qty check sees it (request input or a stored draft line). */
export interface BillableLine {
  path: string;
  itemId: string;
  /** In the main unit (`numeric` text). */
  qty: string;
  goodsReceiptLineId: string | null;
}

/** Largest amount a `numeric(15,2)` column holds, in paise. */
const MAX_AMOUNT_PAISE = 999_999_999_999_999n;
const MONEY_SCALE = 2;
const QUANTITY_SCALE = 3;
const SENT_ORDER_STATUSES: ReadonlySet<string> = new Set(['SENT', 'PARTLY_RECEIVED', 'RECEIVED']);

function paiseOf(amount: string): bigint {
  return BigInt(toScale(amount, MONEY_SCALE).replace('.', ''));
}

/** `YYYY-MM-DD` + `days` (calendar days, no time zone involved). */
export function addDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function grnLabel(grn: GoodsReceiptRef | undefined): string {
  return grn?.number ?? 'the goods receipt';
}

// ---------------------------------------------------------------------------------------------
// GRN links and the billed-qty limit (shared by save and post)

/** Issues of the bill's GRN list; `refs` are the GRNs found (locked at post time). */
export function goodsReceiptIssues(
  ids: readonly string[],
  refs: ReadonlyMap<string, GoodsReceiptRef>,
  supplierId: string,
): FieldIssue[] {
  const issues: FieldIssue[] = [];
  ids.forEach((id, index) => {
    const path = `goodsReceiptIds.${String(index)}`;
    const grn = refs.get(id);
    if (!grn) {
      issues.push({
        path,
        code: 'reference_not_found',
        message: 'Goods receipt not found. Choose one from the list.',
      });
    } else if (grn.supplierId !== supplierId) {
      issues.push({
        path,
        code: 'supplier_mismatch',
        message: `Goods receipt ${grnLabel(grn)} is from another supplier. Choose a GRN of this supplier.`,
      });
    } else if (grn.status === 'CANCELLED') {
      issues.push({
        path,
        code: 'reference_cancelled',
        message: `Goods receipt ${grnLabel(grn)} is cancelled. Remove it from the bill.`,
      });
    } else if (grn.status !== 'POSTED') {
      issues.push({
        path,
        code: 'not_posted',
        message: 'This goods receipt is still a draft. Post it before billing it.',
      });
    }
  });
  return issues;
}

/**
 * Each line's GRN line must belong to one of the bill's GRNs and carry the same item; per GRN line
 * the bill's total may not exceed received − returned − billed on other posted bills. With
 * `lock`, the GRN lines are locked `FOR UPDATE` first (post time).
 */
export async function billableQtyIssues(
  t: TenantTx,
  lines: readonly BillableLine[],
  goodsReceipts: ReadonlyMap<string, GoodsReceiptRef>,
  items: ReadonlyMap<string, Pick<DocumentItem, 'code' | 'uomCode'>>,
  options: { exceptBillId: string | null; lock: boolean },
): Promise<FieldIssue[]> {
  const linked = lines.flatMap((line) =>
    line.goodsReceiptLineId === null ? [] : [{ ...line, grnLineId: line.goodsReceiptLineId }],
  );
  if (linked.length === 0) return [];
  const lineIds = [...new Set(linked.map((line) => line.grnLineId))];
  const grnLines = await findGoodsReceiptLineRefs(t, lineIds, [...goodsReceipts.keys()], {
    lock: options.lock,
  });
  const billed = await billedQtyByGoodsReceiptLine(t, lineIds, options.exceptBillId);

  const issues: FieldIssue[] = [];
  const wanted = new Map<string, { milli: bigint; paths: string[] }>();
  for (const line of linked) {
    const { grnLineId } = line;
    const grnLine = grnLines.get(grnLineId);
    const path = `${line.path}.goodsReceiptLineId`;
    if (!grnLine) {
      issues.push({
        path,
        code: 'reference_not_found',
        message:
          'This GRN line is not on the goods receipts of this bill. Choose a line from them.',
      });
      continue;
    }
    if (grnLine.itemId !== line.itemId) {
      issues.push({
        path,
        code: 'item_mismatch',
        message: 'This GRN line is for a different item. Choose the matching GRN line or item.',
      });
      continue;
    }
    const entry = wanted.get(grnLineId) ?? { milli: 0n, paths: [] };
    entry.milli += numericToMilli(toScale(line.qty, QUANTITY_SCALE));
    entry.paths.push(`${line.path}.qty`);
    wanted.set(grnLineId, entry);
  }

  for (const [grnLineId, entry] of wanted) {
    const grnLine = grnLines.get(grnLineId);
    if (!grnLine) continue;
    const left =
      numericToMilli(grnLine.qty) -
      numericToMilli(grnLine.returnedQty) -
      numericToMilli(billed.get(grnLineId) ?? '0');
    if (entry.milli <= left) continue;
    const item = items.get(grnLine.itemId);
    const available = milliToDisplay(left > 0n ? left : 0n);
    const quantity = item ? `${available} ${item.uomCode} of ${item.code}` : available;
    const grn = grnLabel(goodsReceipts.get(grnLine.goodsReceiptId));
    const message = `Only ${quantity} on ${grn} is left to bill.`;
    for (const path of entry.paths) {
      issues.push({ path, code: 'exceeds_billable', message });
    }
  }
  return issues;
}

/**
 * Supplier bill numbers are unique per supplier among bills that are not cancelled (any case).
 * Takes the advisory lock first, so two saves with the same number queue and the second one fails.
 */
export async function assertSupplierBillNoFree(
  t: TenantTx,
  supplierId: string,
  supplierBillNo: string,
  exceptBillId: string | null,
): Promise<void> {
  await lockSupplierBillNo(t, supplierId, supplierBillNo);
  const taken = await supplierBillNoTaken(t, supplierId, supplierBillNo, exceptBillId);
  if (!taken) return;
  const where = taken.number === null ? 'a draft bill' : `bill ${taken.number}`;
  throw fieldErrors([
    {
      path: 'supplierBillNo',
      code: 'duplicate',
      message: `Bill no ${supplierBillNo} of this supplier is already entered on ${where}. Check the number.`,
    },
  ]);
}

// ---------------------------------------------------------------------------------------------
// Save (create / edit a draft)

function purchaseOrderIssue(
  order: Awaited<ReturnType<typeof findPurchaseOrderRef>>,
  supplierId: string,
): FieldIssue | null {
  const path = 'purchaseOrderId';
  if (!order) {
    return {
      path,
      code: 'reference_not_found',
      message: 'Purchase order not found. Choose one from the list.',
    };
  }
  if (order.supplierId !== supplierId) {
    return {
      path,
      code: 'supplier_mismatch',
      message: `Purchase order ${order.number ?? ''} is for another supplier. Choose an order of this supplier.`,
    };
  }
  if (order.status === 'CANCELLED') {
    return {
      path,
      code: 'reference_cancelled',
      message: `Purchase order ${order.number ?? ''} is cancelled. Choose another order.`,
    };
  }
  if (!SENT_ORDER_STATUSES.has(order.status)) {
    return {
      path,
      code: 'not_posted',
      message: 'This purchase order is still a draft. Choose a sent order.',
    };
  }
  return null;
}

/** Each line's stored quantities (a box on the GRN line stays the same box here) and issues. */
async function lineUnits(
  t: TenantTx,
  input: BillData,
  items: ReadonlyMap<string, DocumentItem>,
  saved: SavedReferences | null,
) {
  const sources = await loadSourceUnits(
    t,
    goodsReceiptLines,
    input.lines.map((line) => line.goodsReceiptLineId),
  );
  return resolveLineUnits(
    input.lines.map((line) => ({ ...line, sourceLineId: line.goodsReceiptLineId })),
    { items, sources, saved: saved?.lines },
  );
}

/** The bill's priced lines and totals (entered quantity × rate, `priceLines`). */
function pricedBill(input: BillData, units: readonly LineUnitValues[], taxMode: TaxMode) {
  const { lines, totals } = priceLines(
    input.lines.map((line, index) => normalisePricedLine(line, unitOf(units, index))),
    taxMode,
  );
  return {
    totals,
    lines: lines.map((line, index): BillLineValues => ({
      ...line,
      gstRate: toScale(String(line.gstRate), MONEY_SCALE),
      goodsReceiptLineId: input.lines[index]?.goodsReceiptLineId ?? null,
    })),
  };
}

function amountIssues(lines: readonly BillLineValues[], grandTotal: string): FieldIssue[] {
  const issues: FieldIssue[] = [];
  lines.forEach((line, index) => {
    if (paiseOf(line.lineTotal) > MAX_AMOUNT_PAISE) {
      issues.push({
        path: `lines.${String(index)}.rate`,
        code: 'amount_too_large',
        message: 'This line total is too large. Check the quantity and rate.',
      });
    }
  });
  if (issues.length === 0 && paiseOf(grandTotal) > MAX_AMOUNT_PAISE) {
    issues.push({
      path: 'lines',
      code: 'amount_too_large',
      message: 'The bill total is too large. Split it into more bills.',
    });
  }
  return issues;
}

/**
 * Validates a save against the database and computes what to store. Throws ONE
 * `validation_failed` with every field issue found (references first, as they gate the rest).
 *
 * Locks, in the order every purchase document takes them (no deadlocks): the supplier bill number →
 * the GRNs → the PO (`FOR SHARE`: neither is cancelled or edited underneath) → with `posts` (the
 * bill is posted in this transaction) the GRN lines `FOR UPDATE`, BEFORE the bill's own lines
 * reference them.
 */
export async function prepareBill(
  t: TenantTx,
  input: BillData,
  saved: SavedReferences | null,
  options: { exceptBillId: string | null; posts: boolean },
): Promise<PreparedBill> {
  await lockSupplierBillNo(t, input.supplierId, input.supplierBillNo);
  const supplier = await findSupplierRef(t, input.supplierId);
  const term =
    input.paymentTermId === null ? null : await findPaymentTermRef(t, input.paymentTermId);
  const items = await loadDocumentItems(
    t,
    input.lines.map((line) => line.itemId),
  );

  const checks: ReferenceCheck[] = [
    {
      path: 'supplierId',
      label: 'Supplier',
      id: input.supplierId,
      savedId: saved?.supplierId,
      load: () =>
        Promise.resolve(supplier && { isActive: supplier.isActive, display: supplier.code }),
    },
    {
      path: 'paymentTermId',
      label: 'Payment term',
      id: input.paymentTermId,
      savedId: saved?.paymentTermId,
      load: () => Promise.resolve(term && { isActive: term.isActive, display: term.name }),
    },
    ...lineItemChecks(input.lines, items, new Set(saved?.lines.map((line) => line.itemId))),
  ];
  await assertActiveReferences(checks);
  if (!supplier) throw new Error('Supplier check passed without a supplier');

  const issues: FieldIssue[] = [];
  const grnRefs = await findGoodsReceiptRefs(t, input.goodsReceiptIds, { lock: true });
  if (input.purchaseOrderId !== null) {
    const issue = purchaseOrderIssue(
      await findPurchaseOrderRef(t, input.purchaseOrderId, { lock: true }),
      supplier.id,
    );
    if (issue) issues.push(issue);
  }
  issues.push(...goodsReceiptIssues(input.goodsReceiptIds, grnRefs, supplier.id));
  const { units, issues: unitIssues } = await lineUnits(t, input, items, saved);
  issues.push(...unitIssues);
  if (issues.length === 0) {
    issues.push(
      ...(await billableQtyIssues(
        t,
        input.lines.map((line, index) => ({
          path: `lines.${String(index)}`,
          itemId: line.itemId,
          qty: unitOf(units, index).qty,
          goodsReceiptLineId: line.goodsReceiptLineId,
        })),
        grnRefs,
        items,
        { exceptBillId: options.exceptBillId, lock: options.posts },
      )),
    );
  }
  if (issues.length > 0) throw fieldErrors(issues);

  const taxMode = taxModeFor(await companyStateCode(t), supplier.stateCode);
  const { lines, totals } = pricedBill(input, units, taxMode);
  const tooLarge = amountIssues(lines, totals.grandTotal);
  if (tooLarge.length > 0) throw fieldErrors(tooLarge);

  return {
    header: {
      supplierId: supplier.id,
      purchaseOrderId: input.purchaseOrderId,
      supplierBillNo: input.supplierBillNo,
      supplierBillDate: input.supplierBillDate,
      documentDate: input.documentDate,
      dueDate: input.dueDate ?? (term ? addDays(input.supplierBillDate, term.days) : null),
      paymentTermId: input.paymentTermId,
      notes: input.notes,
      taxMode,
      ...totals,
    },
    lines,
    goodsReceiptIds: [...new Set(input.goodsReceiptIds)],
  };
}

// ---------------------------------------------------------------------------------------------
// Post

/**
 * Re-checks a draft at post time, under locks: the supplier bill number, the PO, the GRNs
 * (`FOR SHARE`) and the billed-qty limit (GRN lines `FOR UPDATE`).
 */
export async function assertBillPostable(
  t: TenantTx,
  bill: { id: string; supplierId: string; supplierBillNo: string; purchaseOrderId: string | null },
  lines: readonly (BillableLine & { itemCode: string; uomCode: string })[],
  goodsReceiptIds: readonly string[],
): Promise<void> {
  await assertSupplierBillNoFree(t, bill.supplierId, bill.supplierBillNo, bill.id);
  const issues: FieldIssue[] = [];
  if (bill.purchaseOrderId !== null) {
    const issue = purchaseOrderIssue(
      await findPurchaseOrderRef(t, bill.purchaseOrderId),
      bill.supplierId,
    );
    if (issue) issues.push(issue);
  }
  const grnRefs = await findGoodsReceiptRefs(t, goodsReceiptIds, { lock: true });
  issues.push(...goodsReceiptIssues(goodsReceiptIds, grnRefs, bill.supplierId));
  if (issues.length === 0) {
    const items = new Map(
      lines.map((line) => [line.itemId, { code: line.itemCode, uomCode: line.uomCode }]),
    );
    issues.push(
      ...(await billableQtyIssues(t, lines, grnRefs, items, {
        exceptBillId: bill.id,
        lock: true,
      })),
    );
  }
  if (issues.length > 0) throw fieldErrors(issues);
}
