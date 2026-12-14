/**
 * Stock adjustment form values ⇄ API input. Pure, unit-tested.
 *
 * The form holds what the user typed; the backend validates (`stockAdjustmentInputSchema`: a reason
 * from `ADJUSTMENT_REASONS`, add / remove per line from `STOCK_DIRECTIONS`, one line per item, the
 * unit's decimals) and, when posting, refuses a remove that would take stock below zero.
 */
import type { StockAdjustment, StockAdjustmentInput } from '@erp/shared';
import {
  LINE_FIELDS,
  emptyDirectionLine,
  type DirectionLineValues,
} from '@/components/document/document-lines';
import { binIdOrNull } from '../bin/bin.api';

/** An adjustment line with its bin (`''` = none). */
export type AdjustmentLineValues = DirectionLineValues & { binId: string };

export function emptyAdjustmentLine(): AdjustmentLineValues {
  return { ...emptyDirectionLine(), binId: '' };
}

export interface StockAdjustmentFormValues {
  documentDate: string;
  warehouseId: string;
  /** `DAMAGE` … (`ADJUSTMENT_REASONS`), `''` until chosen. */
  reason: string;
  notes: string;
  lines: AdjustmentLineValues[];
}

/** Header fields (server error targets); lines are mapped by `documentFormErrors`. */
export const STOCK_ADJUSTMENT_HEADER_FIELDS = [
  'documentDate',
  'warehouseId',
  'reason',
  'notes',
] as const;

export const STOCK_ADJUSTMENT_LINE_FIELDS = [...LINE_FIELDS['qty-direction'], 'binId'];

/**
 * A new adjustment: dated `today`, the only active warehouse if there is one, one empty line. The
 * reason and each line's direction start unchosen: the user decides, nothing is assumed.
 */
export function emptyStockAdjustmentValues(
  today: string,
  warehouseId: string | null,
): StockAdjustmentFormValues {
  return {
    documentDate: today,
    warehouseId: warehouseId ?? '',
    reason: '',
    notes: '',
    lines: [emptyAdjustmentLine()],
  };
}

/** A saved draft as form values (edit). */
export function toStockAdjustmentFormValues(
  adjustment: StockAdjustment,
): StockAdjustmentFormValues {
  return {
    documentDate: adjustment.documentDate,
    warehouseId: adjustment.warehouse.id,
    reason: adjustment.reason,
    notes: adjustment.notes ?? '',
    lines: adjustment.lines.map((line) => ({
      itemId: line.item.id,
      direction: line.direction,
      qty: line.qty,
      binId: line.bin?.id ?? '',
    })),
  };
}

/**
 * The body of `POST` / `PATCH /inventory/adjustments` (PATCH sends the full input). The reason and
 * directions are sent as typed, `''` included: the backend is the only validator and answers
 * "Choose a reason." / "Choose add or remove." under the field.
 */
export function toStockAdjustmentInput(values: StockAdjustmentFormValues): StockAdjustmentInput {
  return {
    documentDate: values.documentDate,
    warehouseId: values.warehouseId,
    reason: values.reason as StockAdjustmentInput['reason'],
    notes: values.notes,
    lines: values.lines.map((line) => ({
      itemId: line.itemId,
      direction: line.direction as StockAdjustmentInput['lines'][number]['direction'],
      qty: line.qty,
      binId: binIdOrNull(line.binId),
    })),
  };
}
