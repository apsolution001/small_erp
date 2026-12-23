/**
 * Sales return business rules (contract `sales/sales-return.ts`, owner-approved 2026-12-11):
 *
 * - the delivery challan must be of this company and POSTED (not a draft, not cancelled); the
 *   return's customer and warehouse are copied from it (never sent by the browser);
 * - the challan is locked `FOR SHARE` before the return's rows are written, on every save and at
 *   post (`sales-common/delivery-challan-reference.ts`), so a challan cancel running at the same
 *   moment either sees this return or makes this save see `CANCELLED`;
 * - each line's `deliveryChallanLineId` must be a line of THAT challan; the item comes from the
 *   challan line;
 * - a line is entered in the item's main or second unit (`documents/line-units.ts`); the limits below
 *   count its main-unit quantity;
 * - per challan line, the return's quantity may not exceed delivered − already returned (by posted
 *   returns). Checked on every save, and again at post time with the challan lines locked, so two
 *   returns posting at the same time can never over-return;
 * - no price, no GST: a sales return is quantity only.
 */
import type { salesReturnInputSchema } from '@erp/shared';
import type { z } from 'zod';
import { fieldErrors, type FieldIssue } from '../../../core/http/app-error.js';
import { assertStockBins, lineBinChecks } from '../../../core/stock/bin-rules.js';
import { milliToDisplay, milliToNumeric, numericToMilli } from '../../../core/stock/quantity.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { deliveryChallanLines } from '../../../db/schema/index.js';
import { returnLineUnits, unitOf } from '../../documents/document-lines.js';
import { lineUnitValuesOf, type SavedUnitLine } from '../../documents/line-units.js';
import { decimalsMessage, toScale, usedDecimals } from '../../masters/item/item.service.js';
import {
  lockDeliveryChallanForReference,
  type DeliveryChallanReference,
} from '../sales-common/delivery-challan-reference.js';
import {
  deliveryChallanLinesForReturn,
  type DeliveryChallanLineForReturn,
} from './sales-return-references.repo.js';
import type { SalesReturnHeaderValues, SalesReturnLineValues } from './sales-return.repo.js';

/** A parsed (validated) return body. */
export type SalesReturnData = z.output<typeof salesReturnInputSchema>;

export interface PreparedSalesReturn {
  header: SalesReturnHeaderValues;
  lines: SalesReturnLineValues[];
}

/** A line as the returnable check sees it (request input or a stored draft line). */
interface ReturnableLine {
  path: string;
  deliveryChallanLineId: string;
  /** In the main unit. */
  qty: string;
}

const QUANTITY_SCALE = 3;
const CHALLAN_PATH = 'deliveryChallanId';

function challanIssue(challan: DeliveryChallanReference | null): FieldIssue | null {
  if (!challan) {
    return {
      path: CHALLAN_PATH,
      code: 'reference_not_found',
      message: 'Delivery challan not found. Choose one from the list.',
    };
  }
  if (challan.status === 'CANCELLED') {
    return {
      path: CHALLAN_PATH,
      code: 'reference_cancelled',
      message: `Delivery challan ${challan.number ?? ''} is cancelled. Nothing on it can be returned.`,
    };
  }
  if (challan.status !== 'POSTED') {
    return {
      path: CHALLAN_PATH,
      code: 'not_posted',
      message: 'This delivery challan is still a draft. Post it before taking goods back on it.',
    };
  }
  return null;
}

/** The challan, locked `FOR SHARE`, or a field error when it can't be returned against. */
async function postedChallan(t: TenantTx, id: string): Promise<DeliveryChallanReference> {
  const challan = await lockDeliveryChallanForReference(t, id);
  const issue = challanIssue(challan);
  if (issue) throw fieldErrors([issue]);
  if (!challan) throw new Error('Challan check passed without a challan');
  return challan;
}

/**
 * Line rules against the challan's lines: the line must be on the challan, use allowed decimals,
 * and the total per challan line may not exceed what is still returnable.
 */
function lineIssues(
  lines: readonly ReturnableLine[],
  challanLines: ReadonlyMap<string, DeliveryChallanLineForReturn>,
  challanNumber: string,
): FieldIssue[] {
  const issues: FieldIssue[] = [];
  const wanted = new Map<string, { milli: bigint; paths: string[] }>();
  for (const line of lines) {
    const challanLine = challanLines.get(line.deliveryChallanLineId);
    if (!challanLine) {
      issues.push({
        path: `${line.path}.deliveryChallanLineId`,
        code: 'reference_not_found',
        message: 'This line is not on the chosen delivery challan. Choose a line from it.',
      });
      continue;
    }
    if (usedDecimals(line.qty) > challanLine.uomDecimals) {
      issues.push({
        path: `${line.path}.qty`,
        code: 'too_many_decimals',
        message: decimalsMessage(challanLine.uomCode, challanLine.uomDecimals),
      });
      continue;
    }
    const entry = wanted.get(challanLine.id) ?? { milli: 0n, paths: [] };
    entry.milli += numericToMilli(toScale(line.qty, QUANTITY_SCALE));
    entry.paths.push(`${line.path}.qty`);
    wanted.set(challanLine.id, entry);
  }
  for (const [challanLineId, entry] of wanted) {
    const challanLine = challanLines.get(challanLineId);
    if (!challanLine) continue;
    const left = numericToMilli(challanLine.qty) - numericToMilli(challanLine.returnedQty);
    if (entry.milli <= left) continue;
    const available = milliToDisplay(left > 0n ? left : 0n);
    const message = `Only ${available} ${challanLine.uomCode} of ${challanLine.itemCode} on ${challanNumber} can still be returned.`;
    for (const path of entry.paths) issues.push({ path, code: 'exceeds_returnable', message });
  }
  return issues;
}

const uniqueLineIds = (lines: readonly { deliveryChallanLineId: string }[]) => [
  ...new Set(lines.map((line) => line.deliveryChallanLineId)),
];

/** A line of the draft being edited: its bin and unit stay allowed. */
type SavedReturnLine = SavedUnitLine & { binId: string | null; deliveryChallanLineId: string };

/** Each line's stored quantities; throws one error with every unit, link and quantity issue. */
async function checkedUnits(
  t: TenantTx,
  input: SalesReturnData,
  challanLines: ReadonlyMap<string, DeliveryChallanLineForReturn>,
  challanNumber: string,
  saved: readonly SavedReturnLine[],
) {
  const { units, issues, refused } = await returnLineUnits(
    t,
    deliveryChallanLines,
    input.lines.map((line) => ({ ...line, sourceLineId: line.deliveryChallanLineId })),
    saved.map((line) => ({ ...line, sourceLineId: line.deliveryChallanLineId })),
  );
  // A line refused for its unit or decimals has its message already; an unknown challan line has not.
  const toCheck = input.lines.flatMap((line, index) =>
    refused.has(index) && challanLines.has(line.deliveryChallanLineId)
      ? []
      : [{ ...line, qty: unitOf(units, index).qty, path: `lines.${String(index)}` }],
  );
  const all = [...issues, ...lineIssues(toCheck, challanLines, challanNumber)];
  if (all.length > 0) throw fieldErrors(all);
  return units;
}

/** Validates a draft save against the challan (locked `FOR SHARE`) and returns what to store. */
export async function prepareSalesReturn(
  t: TenantTx,
  input: SalesReturnData,
  saved: readonly SavedReturnLine[] = [],
): Promise<PreparedSalesReturn> {
  const challan = await postedChallan(t, input.deliveryChallanId);
  const challanLines = await deliveryChallanLinesForReturn(
    t,
    challan.id,
    uniqueLineIds(input.lines),
  );
  const number = challan.number ?? 'the delivery challan';
  const units = await checkedUnits(t, input, challanLines, number, saved);
  // The goods go back into a bin of the challan's warehouse (required when it uses bins).
  const savedBinIds = saved.map((line) => line.binId);
  await assertStockBins(t, lineBinChecks(challan.warehouseId, input.lines, savedBinIds));
  return {
    header: {
      deliveryChallanId: challan.id,
      customerId: challan.customerId,
      warehouseId: challan.warehouseId,
      documentDate: input.documentDate,
      reason: input.reason,
      notes: input.notes,
    },
    lines: input.lines.map((line, index) => {
      const challanLine = challanLines.get(line.deliveryChallanLineId);
      if (!challanLine) throw new Error('Challan line check passed without the line');
      return {
        deliveryChallanLineId: challanLine.id,
        itemId: challanLine.itemId,
        binId: line.binId,
        ...lineUnitValuesOf(unitOf(units, index)),
      };
    }),
  };
}

/**
 * Re-checks a draft at post time, under locks: the challan (`FOR SHARE`, still POSTED) and the
 * returnable quantity (challan lines `FOR UPDATE`). The customer and warehouse stored on the
 * draft were copied from the challan, whose header can't change once posted.
 */
export async function assertSalesReturnPostable(
  t: TenantTx,
  deliveryChallanId: string,
  lines: readonly { lineNo: number; deliveryChallanLineId: string; qty: string }[],
): Promise<void> {
  const challan = await postedChallan(t, deliveryChallanId);
  const challanLines = await deliveryChallanLinesForReturn(t, challan.id, uniqueLineIds(lines), {
    lock: true,
  });
  const issues = lineIssues(
    lines.map((line) => ({ ...line, path: `lines.${String(line.lineNo - 1)}` })),
    challanLines,
    challan.number ?? 'the delivery challan',
  );
  if (issues.length > 0) throw fieldErrors(issues);
}

/**
 * Locks what a cancel changes, in the post's order: the challan `FOR SHARE` (whatever its status:
 * a posted return keeps its challan from being cancelled, so it is POSTED in practice) and the
 * challan lines `FOR UPDATE`.
 */
export async function lockForSalesReturnCancel(
  t: TenantTx,
  deliveryChallanId: string,
  lines: readonly { deliveryChallanLineId: string }[],
): Promise<void> {
  await lockDeliveryChallanForReference(t, deliveryChallanId);
  await deliveryChallanLinesForReturn(t, deliveryChallanId, uniqueLineIds(lines), { lock: true });
}

/** Total quantity per challan line of a set of return lines (`numeric` text), for `returned_qty`. */
export function qtyByDeliveryChallanLine(
  lines: readonly { deliveryChallanLineId: string; qty: string }[],
  sign: 1 | -1,
): { deliveryChallanLineId: string; delta: string }[] {
  const totals = new Map<string, bigint>();
  for (const line of lines) {
    totals.set(
      line.deliveryChallanLineId,
      (totals.get(line.deliveryChallanLineId) ?? 0n) + numericToMilli(line.qty),
    );
  }
  return [...totals.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([deliveryChallanLineId, milli]) => ({
      deliveryChallanLineId,
      delta: milliToNumeric(sign === 1 ? milli : -milli),
    }));
}
