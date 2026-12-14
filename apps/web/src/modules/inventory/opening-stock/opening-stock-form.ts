/**
 * Opening stock form values ⇄ API input. Pure, unit-tested.
 *
 * The form holds what the user typed; the backend validates (`openingStockInputSchema`, one line
 * per item, the unit's decimals) and, when posting, the one-time start balance rule.
 */
import type { OpeningStock, OpeningStockInput } from '@erp/shared';
import {
  LINE_FIELDS,
  emptyBinQtyLine,
  type BinQtyLineValues,
} from '@/components/document/document-lines';
import { binIdOrNull } from '../bin/bin.api';

export interface OpeningStockFormValues {
  documentDate: string;
  warehouseId: string;
  notes: string;
  lines: BinQtyLineValues[];
}

/** Header fields (server error targets); lines are mapped by `documentFormErrors`. */
export const OPENING_STOCK_HEADER_FIELDS = ['documentDate', 'warehouseId', 'notes'] as const;

export const OPENING_STOCK_LINE_FIELDS = [...LINE_FIELDS.qty, 'binId'];

/** A new opening stock: dated `today`, the only active warehouse if there is one, one empty line. */
export function emptyOpeningStockValues(
  today: string,
  warehouseId: string | null,
): OpeningStockFormValues {
  return {
    documentDate: today,
    warehouseId: warehouseId ?? '',
    notes: '',
    lines: [emptyBinQtyLine()],
  };
}

/** A saved draft as form values (edit). */
export function toOpeningStockFormValues(openingStock: OpeningStock): OpeningStockFormValues {
  return {
    documentDate: openingStock.documentDate,
    warehouseId: openingStock.warehouse.id,
    notes: openingStock.notes ?? '',
    lines: openingStock.lines.map((line) => ({
      itemId: line.item.id,
      qty: line.qty,
      binId: line.bin?.id ?? '',
    })),
  };
}

/** The body of `POST` / `PATCH /inventory/opening-stock` (PATCH sends the full input). */
export function toOpeningStockInput(values: OpeningStockFormValues): OpeningStockInput {
  return {
    documentDate: values.documentDate,
    warehouseId: values.warehouseId,
    notes: values.notes,
    lines: values.lines.map((line) => ({
      itemId: line.itemId,
      qty: line.qty,
      binId: binIdOrNull(line.binId),
    })),
  };
}
