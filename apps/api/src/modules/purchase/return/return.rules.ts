/**
 * Purchase return business rules (contract `purchase/purchase.ts`, owner decisions 2026-12-09):
 *
 * - the GRN must be of this company and POSTED (not a draft, not cancelled); the return's
 *   supplier and warehouse are copied from it (never sent by the browser);
 * - each line's `goodsReceiptLineId` must be a line of THAT GRN; the item comes from the GRN line;
 * - a line is entered in the item's main or second unit, a box as on the GRN line
 *   (`documents/line-units.ts`); the limits below count its main-unit quantity;
 * - per GRN line, the return's quantity may not exceed received − already returned (by posted
 *   returns). Checked on every save, and again at post time with the GRN lines locked, so two
 *   returns posting at the same time can never over-return;
 * - stock itself is checked by the stock engine at post time (negative stock is blocked).
 */
import type { purchaseReturnInputSchema } from '@erp/shared';
import type { z } from 'zod';
import { fieldErrors, type FieldIssue } from '../../../core/http/app-error.js';
import { assertStockBins, lineBinChecks } from '../../../core/stock/bin-rules.js';
import { milliToDisplay, milliToNumeric, numericToMilli } from '../../../core/stock/quantity.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { goodsReceiptLines } from '../../../db/schema/index.js';
import { returnLineUnits, unitOf } from '../../documents/document-lines.js';
import { lineUnitValuesOf, type SavedUnitLine } from '../../documents/line-units.js';
import { decimalsMessage, toScale, usedDecimals } from '../../masters/item/item.service.js';
import {
  findGoodsReceiptForReturn,
  goodsReceiptLinesForReturn,
  type GoodsReceiptForReturn,
  type GoodsReceiptLineForReturn,
} from './return-references.repo.js';
import type { ReturnHeaderValues, ReturnLineValues } from './return.repo.js';

/** A parsed (validated) return body. */
export type ReturnData = z.output<typeof purchaseReturnInputSchema>;

export interface PreparedReturn {
  header: ReturnHeaderValues;
  lines: ReturnLineValues[];
}

/** A line as the returnable check sees it (request input or a stored draft line). */
interface ReturnableLine {
  path: string;
  goodsReceiptLineId: string;
  /** In the main unit. */
  qty: string;
}

const QUANTITY_SCALE = 3;

function goodsReceiptIssue(grn: GoodsReceiptForReturn | null): FieldIssue | null {
  const path = 'goodsReceiptId';
  if (!grn) {
    return {
      path,
      code: 'reference_not_found',
      message: 'Goods receipt not found. Choose one from the list.',
    };
  }
  if (grn.status === 'CANCELLED') {
    return {
      path,
      code: 'reference_cancelled',
      message: `Goods receipt ${grn.number ?? ''} is cancelled. Nothing on it can be returned.`,
    };
  }
  if (grn.status !== 'POSTED') {
    return {
      path,
      code: 'not_posted',
      message: 'This goods receipt is still a draft. Post it before returning goods from it.',
    };
  }
  return null;
}

/**
 * Line rules against the GRN's lines: the line must be on the GRN, use allowed decimals, and the
 * total per GRN line may not exceed what is still returnable.
 */
function lineIssues(
  lines: readonly ReturnableLine[],
  grnLines: ReadonlyMap<string, GoodsReceiptLineForReturn>,
  grnNumber: string,
): FieldIssue[] {
  const issues: FieldIssue[] = [];
  const wanted = new Map<string, { milli: bigint; paths: string[] }>();
  for (const line of lines) {
    const grnLine = grnLines.get(line.goodsReceiptLineId);
    if (!grnLine) {
      issues.push({
        path: `${line.path}.goodsReceiptLineId`,
        code: 'reference_not_found',
        message: 'This line is not on the chosen goods receipt. Choose a line from it.',
      });
      continue;
    }
    if (usedDecimals(line.qty) > grnLine.uomDecimals) {
      issues.push({
        path: `${line.path}.qty`,
        code: 'too_many_decimals',
        message: decimalsMessage(grnLine.uomCode, grnLine.uomDecimals),
      });
      continue;
    }
    const entry = wanted.get(grnLine.id) ?? { milli: 0n, paths: [] };
    entry.milli += numericToMilli(toScale(line.qty, QUANTITY_SCALE));
    entry.paths.push(`${line.path}.qty`);
    wanted.set(grnLine.id, entry);
  }
  for (const [grnLineId, entry] of wanted) {
    const grnLine = grnLines.get(grnLineId);
    if (!grnLine) continue;
    const left = numericToMilli(grnLine.qty) - numericToMilli(grnLine.returnedQty);
    if (entry.milli <= left) continue;
    const available = milliToDisplay(left > 0n ? left : 0n);
    const message = `Only ${available} ${grnLine.uomCode} of ${grnLine.itemCode} on ${grnNumber} can still be returned.`;
    for (const path of entry.paths) issues.push({ path, code: 'exceeds_returnable', message });
  }
  return issues;
}

/** A line of the draft being edited: its bin and unit stay allowed. */
type SavedReturnLine = SavedUnitLine & { binId: string | null; goodsReceiptLineId: string };

/** Each line's stored quantities; throws one error with every unit, link and quantity issue. */
async function checkedUnits(
  t: TenantTx,
  input: ReturnData,
  grnLines: ReadonlyMap<string, GoodsReceiptLineForReturn>,
  grnNumber: string,
  saved: readonly SavedReturnLine[],
) {
  const { units, issues, refused } = await returnLineUnits(
    t,
    goodsReceiptLines,
    input.lines.map((line) => ({ ...line, sourceLineId: line.goodsReceiptLineId })),
    saved.map((line) => ({ ...line, sourceLineId: line.goodsReceiptLineId })),
  );
  // A line refused for its unit or decimals has its message already; an unknown GRN line has not.
  const toCheck = input.lines.flatMap((line, index) =>
    refused.has(index) && grnLines.has(line.goodsReceiptLineId)
      ? []
      : [{ ...line, qty: unitOf(units, index).qty, path: `lines.${String(index)}` }],
  );
  const all = [...issues, ...lineIssues(toCheck, grnLines, grnNumber)];
  if (all.length > 0) throw fieldErrors(all);
  return units;
}

/**
 * Validates a save against the GRN and returns what to store. `posts` (the return is posted in this
 * transaction) takes the post's locks here already, BEFORE the return's lines reference the GRN's:
 * two returns of one line saved at the same moment then queue instead of blocking each other.
 */
export async function prepareReturn(
  t: TenantTx,
  input: ReturnData,
  saved: readonly SavedReturnLine[],
  options: { posts: boolean },
): Promise<PreparedReturn> {
  const locks = { lock: options.posts };
  const grn = await findGoodsReceiptForReturn(t, input.goodsReceiptId, locks);
  const issue = goodsReceiptIssue(grn);
  if (issue) throw fieldErrors([issue]);
  if (!grn) throw new Error('GRN check passed without a GRN');
  const grnLines = await goodsReceiptLinesForReturn(
    t,
    grn.id,
    [...new Set(input.lines.map((line) => line.goodsReceiptLineId))],
    locks,
  );
  const units = await checkedUnits(t, input, grnLines, grn.number ?? 'the goods receipt', saved);
  // The goods leave from a bin of the GRN's warehouse (required when it uses bins).
  const savedBinIds = saved.map((line) => line.binId);
  await assertStockBins(t, lineBinChecks(grn.warehouseId, input.lines, savedBinIds));
  return {
    header: {
      goodsReceiptId: grn.id,
      supplierId: grn.supplierId,
      warehouseId: grn.warehouseId,
      documentDate: input.documentDate,
      reason: input.reason,
      notes: input.notes,
    },
    lines: input.lines.map((line, index) => {
      const grnLine = grnLines.get(line.goodsReceiptLineId);
      if (!grnLine) throw new Error('GRN line check passed without the line');
      return {
        goodsReceiptLineId: grnLine.id,
        itemId: grnLine.itemId,
        binId: line.binId,
        ...lineUnitValuesOf(unitOf(units, index)),
      };
    }),
  };
}

/**
 * Re-checks a draft at post time, under locks: the GRN (`FOR SHARE`, still POSTED) and the
 * returnable quantity (GRN lines `FOR UPDATE`). The GRN header must still match the stored
 * supplier and warehouse (they were copied from it).
 */
export async function assertReturnPostable(
  t: TenantTx,
  goodsReceiptId: string,
  lines: readonly { lineNo: number; goodsReceiptLineId: string; qty: string }[],
): Promise<void> {
  const grn = await findGoodsReceiptForReturn(t, goodsReceiptId, { lock: true });
  const issue = goodsReceiptIssue(grn);
  if (issue) throw fieldErrors([issue]);
  if (!grn) throw new Error('GRN check passed without a GRN');
  const grnLines = await goodsReceiptLinesForReturn(
    t,
    grn.id,
    [...new Set(lines.map((line) => line.goodsReceiptLineId))],
    { lock: true },
  );
  const issues = lineIssues(
    lines.map((line) => ({ ...line, path: `lines.${String(line.lineNo - 1)}` })),
    grnLines,
    grn.number ?? 'the goods receipt',
  );
  if (issues.length > 0) throw fieldErrors(issues);
}

/** Total quantity per GRN line of a set of return lines (`numeric` text), for `returned_qty`. */
export function qtyByGoodsReceiptLine(
  lines: readonly { goodsReceiptLineId: string; qty: string }[],
  sign: 1 | -1,
): { goodsReceiptLineId: string; delta: string }[] {
  const totals = new Map<string, bigint>();
  for (const line of lines) {
    totals.set(
      line.goodsReceiptLineId,
      (totals.get(line.goodsReceiptLineId) ?? 0n) + numericToMilli(line.qty),
    );
  }
  return [...totals.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([goodsReceiptLineId, milli]) => ({
      goodsReceiptLineId,
      delta: milliToNumeric(sign === 1 ? milli : -milli),
    }));
}
