/**
 * Server errors of document screens. Pure, unit-tested.
 *
 * 1. `documentFormErrors`: a failed save → messages under header fields and under the right cell
 *    of the right line (`lines.2.qty` → `lines[2].qty`, see `core/forms/server-errors.ts`). A line
 *    error on a field the editor does not show (`lines.2.purchaseOrderLineId`) or on the line as a
 *    whole (`lines.2`) goes under that line's item cell, so it is still next to its line. An error
 *    for a line that is not on the screen goes to the Alert above the form.
 * 2. `stockShortages`: the lines of an `insufficient_stock` answer (`details.shortages`), so a
 *    post / cancel dialog can list them.
 */
import { z } from 'zod';
import { isApiError } from '@/core/api/api-error';
import {
  serverFormErrors,
  type ServerFormErrorOptions,
  type ServerFormErrors,
} from '@/core/forms/server-errors';

/** The array field every document form uses for its lines. */
export const LINES_FIELD = 'lines';

/** The field a line error goes to when its own field has no cell (it identifies the line). */
export const LINE_ANCHOR_FIELD = 'itemId';

const LINE_PATH = /^lines\[(\d+)\](?:\.(.+))?$/;

export interface DocumentErrorOptions {
  /** Header field names of the form (`supplierId`, `documentDate` …). */
  readonly header: readonly string[];
  /** Line fields the editor shows a cell for (`itemId`, `qty`, `rate` …). */
  readonly lineFields: readonly string[];
  /** Number of lines on the screen now. */
  readonly lineCount: number;
  readonly codeToField?: ServerFormErrorOptions['codeToField'];
}

/** Where a line error is shown: its own cell, or the line's item cell; `null` = not on screen. */
export function lineErrorTarget(
  name: string,
  lineFields: readonly string[],
  lineCount: number,
): string | null {
  const match = LINE_PATH.exec(name);
  if (!match) return null;
  const index = Number(match[1]);
  if (index >= lineCount) return null;
  const field = match[2];
  const target = field !== undefined && lineFields.includes(field) ? field : LINE_ANCHOR_FIELD;
  return `${LINES_FIELD}[${String(index)}].${target}`;
}

/** Field and Alert messages of a failed document save (see the file comment). */
export function documentFormErrors(
  error: unknown,
  options: DocumentErrorOptions,
): ServerFormErrors {
  const isKnown = (name: string) =>
    name === LINES_FIELD ||
    options.header.includes(name) ||
    lineErrorTarget(name, options.lineFields, options.lineCount) !== null;
  const mapped = serverFormErrors(error, { fields: isKnown, codeToField: options.codeToField });

  const fields: Record<string, string> = {};
  for (const [name, message] of Object.entries(mapped.fields)) {
    const target = lineErrorTarget(name, options.lineFields, options.lineCount) ?? name;
    fields[target] ??= message;
  }
  return { fields, form: mapped.form };
}

/** One line of an `insufficient_stock` answer (the API's `StockShortage`). */
export const stockShortageSchema = z.object({
  itemId: z.string(),
  warehouseId: z.string(),
  itemCode: z.string(),
  itemName: z.string(),
  uom: z.string(),
  warehouseName: z.string(),
  /** The bin, in a warehouse that uses bins (older answers have none). */
  binCode: z.string().nullable().optional(),
  /** Stock on hand before the action. */
  available: z.string(),
  /** Quantity the action needed. */
  requested: z.string(),
});
export type StockShortage = z.infer<typeof stockShortageSchema>;

const shortageDetailsSchema = z.object({ shortages: z.array(stockShortageSchema) });

/** The shortage lines of an `insufficient_stock` error; `[]` for any other error. */
export function stockShortages(error: unknown): StockShortage[] {
  if (!isApiError(error) || error.code !== 'insufficient_stock') return [];
  const parsed = shortageDetailsSchema.safeParse(error.details);
  return parsed.success ? parsed.data.shortages : [];
}
