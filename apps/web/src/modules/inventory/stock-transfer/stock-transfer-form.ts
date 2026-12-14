/**
 * Stock transfer form values ⇄ API input. Pure, unit-tested.
 *
 * The form holds what the user typed; the backend validates (`stockTransferInputSchema`, the two
 * warehouses differ, or are one warehouse with bins for a bin-to-bin move, one line per item and
 * bins, the unit's
 * decimals) and, when posting, refuses a line that needs more than the FROM warehouse holds.
 */
import type { StockTransfer, StockTransferInput } from '@erp/shared';
import {
  LINE_FIELDS,
  emptyQtyLine,
  type QtyLineValues,
} from '@/components/document/document-lines';
import { binIdOrNull } from '../bin/bin.api';

/** A transfer line with the bins it leaves and enters (`''` = none). */
export type TransferLineValues = QtyLineValues & { fromBinId: string; toBinId: string };

export function emptyTransferLine(): TransferLineValues {
  return { ...emptyQtyLine(), fromBinId: '', toBinId: '' };
}

export interface StockTransferFormValues {
  documentDate: string;
  fromWarehouseId: string;
  toWarehouseId: string;
  notes: string;
  lines: TransferLineValues[];
}

/** Header fields (server error targets); lines are mapped by `documentFormErrors`. */
export const STOCK_TRANSFER_HEADER_FIELDS = [
  'documentDate',
  'fromWarehouseId',
  'toWarehouseId',
  'notes',
] as const;

export const STOCK_TRANSFER_LINE_FIELDS = [...LINE_FIELDS.qty, 'fromBinId', 'toBinId'];

/**
 * A new transfer: dated `today`, one empty line. Both warehouses start unchosen: a transfer needs
 * two, so there is no "only warehouse" to pick, and the user decides which way the stock moves.
 */
export function emptyStockTransferValues(today: string): StockTransferFormValues {
  return {
    documentDate: today,
    fromWarehouseId: '',
    toWarehouseId: '',
    notes: '',
    lines: [emptyTransferLine()],
  };
}

/** A saved draft as form values (edit). */
export function toStockTransferFormValues(transfer: StockTransfer): StockTransferFormValues {
  return {
    documentDate: transfer.documentDate,
    fromWarehouseId: transfer.fromWarehouse.id,
    toWarehouseId: transfer.toWarehouse.id,
    notes: transfer.notes ?? '',
    lines: transfer.lines.map((line) => ({
      itemId: line.item.id,
      qty: line.qty,
      fromBinId: line.fromBin?.id ?? '',
      toBinId: line.toBin?.id ?? '',
    })),
  };
}

/**
 * The body of `POST` / `PATCH /inventory/stock-transfers` (PATCH sends the full input). Empty
 * warehouses are sent as typed: the backend is the only validator and answers under the field.
 */
export function toStockTransferInput(values: StockTransferFormValues): StockTransferInput {
  return {
    documentDate: values.documentDate,
    fromWarehouseId: values.fromWarehouseId,
    toWarehouseId: values.toWarehouseId,
    notes: values.notes,
    lines: values.lines.map((line) => ({
      itemId: line.itemId,
      qty: line.qty,
      fromBinId: binIdOrNull(line.fromBinId),
      toBinId: binIdOrNull(line.toBinId),
    })),
  };
}
