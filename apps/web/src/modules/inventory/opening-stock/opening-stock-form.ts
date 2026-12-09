/**
 * Opening stock form values ⇄ API input. Pure, unit-tested.
 *
 * The form holds what the user typed; the backend validates (`openingStockInputSchema`, one line
 * per item, the unit's decimals) and, when posting, the one-time start balance rule.
 */
import type { OpeningStock, OpeningStockInput } from '@erp/shared';
import {
  LINE_FIELDS,
  emptyQtyLine,
  type QtyLineValues,
} from '@/components/document/document-lines';

export interface OpeningStockFormValues {
  documentDate: string;
  warehouseId: string;
  notes: string;
  lines: QtyLineValues[];
}

/** Header fields (server error targets); lines are mapped by `documentFormErrors`. */
export const OPENING_STOCK_HEADER_FIELDS = ['documentDate', 'warehouseId', 'notes'] as const;

export const OPENING_STOCK_LINE_FIELDS = LINE_FIELDS.qty;

/** A new opening stock: dated `today`, the only active warehouse if there is one, one empty line. */
export function emptyOpeningStockValues(
  today: string,
  warehouseId: string | null,
): OpeningStockFormValues {
  return {
    documentDate: today,
    warehouseId: warehouseId ?? '',
    notes: '',
    lines: [emptyQtyLine()],
  };
}

/** A saved draft as form values (edit). */
export function toOpeningStockFormValues(openingStock: OpeningStock): OpeningStockFormValues {
  return {
    documentDate: openingStock.documentDate,
    warehouseId: openingStock.warehouse.id,
    notes: openingStock.notes ?? '',
    lines: openingStock.lines.map((line) => ({ itemId: line.item.id, qty: line.qty })),
  };
}

/** The body of `POST` / `PATCH /inventory/opening-stock` (PATCH sends the full input). */
export function toOpeningStockInput(values: OpeningStockFormValues): OpeningStockInput {
  return {
    documentDate: values.documentDate,
    warehouseId: values.warehouseId,
    notes: values.notes,
    lines: values.lines.map((line) => ({ itemId: line.itemId, qty: line.qty })),
  };
}
