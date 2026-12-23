/**
 * Sales return form values ⇄ API input. Pure, unit-tested.
 *
 * A return's lines are the lines of ONE posted delivery challan
 * (`GET /sales/delivery-challans/:id/returnable`): one row per challan line with qty left to
 * return, the quantity typed by the user. Rows left empty or 0 are not sent (the user takes back
 * only some lines); the backend validates the rest (`salesReturnInputSchema`, returnable limit,
 * unit decimals). Because rows are dropped, the server's line numbers (`lines.1.qty`) are mapped
 * back to the rows on screen (`toFormLineErrors`).
 */
import type { SalesReturn, SalesReturnInput } from '@erp/shared';
import { LINES_FIELD } from '@/components/document/document-errors';
import { prefillLineUnit, savedQuantityValues } from '@/components/document/document-line-units';
import {
  ENTERED_QTY_LINE_FIELDS,
  type EnteredQtyLineValues,
} from '@/components/document/document-lines';
import { binIdOrNull } from '@/modules/inventory/bin/bin.api';
import type { DeliveryChallanReturnable } from './sales-return.api';

export interface SalesReturnLineValues extends EnteredQtyLineValues {
  /** The challan line returned against (fixed: rows come from the challan). */
  deliveryChallanLineId: string;
  /** The bin the goods go back into (suggested: the challan line's bin; `''` = none). */
  binId: string;
}

export interface SalesReturnFormValues {
  deliveryChallanId: string;
  documentDate: string;
  reason: string;
  notes: string;
  lines: SalesReturnLineValues[];
}

/** Header fields (server error targets); lines are mapped by `documentFormErrors`. */
export const SALES_RETURN_HEADER_FIELDS = [
  'deliveryChallanId',
  'documentDate',
  'reason',
  'notes',
] as const;

export const SALES_RETURN_LINE_FIELDS = [...ENTERED_QTY_LINE_FIELDS, 'binId'];

/** An empty quantity in the challan line's unit when what is left is exact in it, else the main unit. */
function nothingReturnedYet(line: DeliveryChallanReturnable['lines'][number]) {
  return { qty: '', uomId: prefillLineUnit(line, line.returnableQty).uomId };
}

/** One row per challan line still returnable, quantity empty (the user types what comes back). */
export function linesFromReturnable(
  returnable: Pick<DeliveryChallanReturnable, 'lines'>,
): SalesReturnLineValues[] {
  return returnable.lines.map((line) => ({
    itemId: line.item.id,
    ...nothingReturnedYet(line),
    deliveryChallanLineId: line.deliveryChallanLineId,
    binId: line.bin?.id ?? '',
  }));
}

/** A new return: dated `today`; a challan's rows when opened for one. */
export function emptySalesReturnValues(
  today: string,
  returnable: DeliveryChallanReturnable | null,
): SalesReturnFormValues {
  return {
    deliveryChallanId: returnable?.deliveryChallan.id ?? '',
    documentDate: today,
    reason: '',
    notes: '',
    lines: returnable === null ? [] : linesFromReturnable(returnable),
  };
}

/**
 * A saved draft as form values (edit): every challan line still returnable, with the draft's
 * quantity where the draft has one, then any draft line that is no longer returnable (kept, so the
 * user sees it and the server says why).
 */
export function toSalesReturnFormValues(
  draft: SalesReturn,
  returnable: DeliveryChallanReturnable | undefined,
): SalesReturnFormValues {
  const remaining = [...draft.lines];
  const takeDraftLine = (deliveryChallanLineId: string) => {
    const index = remaining.findIndex(
      (line) => line.deliveryChallanLineId === deliveryChallanLineId,
    );
    return index === -1 ? undefined : remaining.splice(index, 1)[0];
  };
  const fromChallan =
    returnable?.deliveryChallan.id === draft.deliveryChallan.id
      ? returnable.lines.map((line) => {
          const saved = takeDraftLine(line.deliveryChallanLineId);
          return {
            itemId: line.item.id,
            ...(saved === undefined ? nothingReturnedYet(line) : savedQuantityValues(saved)),
            deliveryChallanLineId: line.deliveryChallanLineId,
            binId: saved?.bin?.id ?? line.bin?.id ?? '',
          };
        })
      : [];
  return {
    deliveryChallanId: draft.deliveryChallan.id,
    documentDate: draft.documentDate,
    reason: draft.reason ?? '',
    notes: draft.notes ?? '',
    lines: [
      ...fromChallan,
      ...remaining.map((line) => ({
        itemId: line.item.id,
        ...savedQuantityValues(line),
        deliveryChallanLineId: line.deliveryChallanLineId,
        binId: line.bin?.id ?? '',
      })),
    ],
  };
}

const DECIMAL_TEXT = /^\d*\.?\d*$/;

/** A row the user is not returning: empty, or a number equal to 0 (`0`, `0.000`). */
export function isNothingToReturn(qty: string): boolean {
  const text = qty.trim();
  if (text === '') return true;
  return DECIMAL_TEXT.test(text) && /\d/.test(text) && Number(text) === 0;
}

export interface SalesReturnSubmission {
  readonly input: SalesReturnInput;
  /** Row on screen of each sent line: `formIndexOf[1]` is the row of the API's `lines.1`. */
  readonly formIndexOf: readonly number[];
}

/** The body of `POST` / `PATCH /sales/returns` (rows with nothing to return left out). */
export function toSalesReturnSubmission(values: SalesReturnFormValues): SalesReturnSubmission {
  const formIndexOf: number[] = [];
  const lines: SalesReturnInput['lines'] = [];
  values.lines.forEach((line, index) => {
    if (isNothingToReturn(line.qty)) return;
    formIndexOf.push(index);
    lines.push({
      deliveryChallanLineId: line.deliveryChallanLineId,
      qty: line.qty,
      uomId: line.uomId,
      binId: binIdOrNull(line.binId),
    });
  });
  return {
    input: {
      deliveryChallanId: values.deliveryChallanId,
      documentDate: values.documentDate,
      reason: values.reason,
      notes: values.notes,
      lines,
    },
    formIndexOf,
  };
}

const SENT_LINE = new RegExp(`^${LINES_FIELD}\\[(\\d+)\\](.*)$`);

/**
 * Field errors of a save (from `documentFormErrors` with the SENT line count) with each sent
 * line's index turned into its row on screen. Other fields are kept as they are.
 */
export function toFormLineErrors(
  fields: Readonly<Record<string, string>>,
  formIndexOf: readonly number[],
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, message] of Object.entries(fields)) {
    const match = SENT_LINE.exec(name);
    const row = match === null ? undefined : formIndexOf[Number(match[1])];
    const target =
      match === null || row === undefined
        ? name
        : `${LINES_FIELD}[${String(row)}]${match[2] ?? ''}`;
    result[target] ??= message;
  }
  return result;
}
