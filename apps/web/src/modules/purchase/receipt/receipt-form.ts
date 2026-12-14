/**
 * Goods receipt form values ⇄ API input, and PO pending lines → GRN lines. Pure, unit-tested.
 *
 * The form holds what the user typed; the backend validates (`goodsReceiptInputSchema`), including
 * that a line linked to a PO line does not receive more than is pending there. Empty optional
 * references (`''` from a combobox) are sent as `null`.
 */
import type { GoodsReceipt, GoodsReceiptInput, purchaseOrderPendingSchema } from '@erp/shared';
import type { z } from 'zod';
import { LINE_FIELDS, type QtyLineValues } from '@/components/document/document-lines';
import { binIdOrNull } from '@/modules/inventory/bin/bin.api';

export type PurchaseOrderPending = z.infer<typeof purchaseOrderPendingSchema>;

export interface GoodsReceiptLineValues extends QtyLineValues {
  /** The PO line this line receives against; `null` for a line not on the PO. */
  purchaseOrderLineId: string | null;
  /** The bin the goods go into (`''` = none; only when the warehouse uses bins). */
  binId: string;
}

export interface GoodsReceiptFormValues {
  supplierId: string;
  purchaseOrderId: string;
  documentDate: string;
  warehouseId: string;
  supplierDocNo: string;
  notes: string;
  lines: GoodsReceiptLineValues[];
}

/** Header fields (server error targets); lines are mapped by `documentFormErrors`. */
export const GOODS_RECEIPT_HEADER_FIELDS = [
  'supplierId',
  'purchaseOrderId',
  'documentDate',
  'warehouseId',
  'supplierDocNo',
  'notes',
] as const;

export const GOODS_RECEIPT_LINE_FIELDS = [...LINE_FIELDS.qty, 'binId'];

export function emptyGoodsReceiptLine(): GoodsReceiptLineValues {
  return { itemId: '', qty: '', purchaseOrderLineId: null, binId: '' };
}

/** One line per PO line still to receive, with its whole pending quantity (the user can lower it). */
export function linesFromPending(pending: PurchaseOrderPending): GoodsReceiptLineValues[] {
  return pending.lines.map((line) => ({
    itemId: line.item.id,
    qty: line.pendingQty,
    purchaseOrderLineId: line.purchaseOrderLineId,
    binId: '',
  }));
}

/** A new GRN: dated `today`, the only active warehouse if there is one, a PO's lines if given. */
export function emptyGoodsReceiptValues(
  today: string,
  warehouseId: string | null,
  pending: PurchaseOrderPending | null,
): GoodsReceiptFormValues {
  return {
    supplierId: pending?.purchaseOrder.supplier.id ?? '',
    purchaseOrderId: pending?.purchaseOrder.id ?? '',
    documentDate: today,
    warehouseId: warehouseId ?? '',
    supplierDocNo: '',
    notes: '',
    lines: pending === null ? [emptyGoodsReceiptLine()] : linesFromPending(pending),
  };
}

/** A saved draft as form values (edit). */
export function toGoodsReceiptFormValues(receipt: GoodsReceipt): GoodsReceiptFormValues {
  return {
    supplierId: receipt.supplier.id,
    purchaseOrderId: receipt.purchaseOrder?.id ?? '',
    documentDate: receipt.documentDate,
    warehouseId: receipt.warehouse.id,
    supplierDocNo: receipt.supplierDocNo ?? '',
    notes: receipt.notes ?? '',
    lines: receipt.lines.map((line) => ({
      itemId: line.item.id,
      qty: line.qty,
      purchaseOrderLineId: line.purchaseOrderLineId,
      binId: line.bin?.id ?? '',
    })),
  };
}

/** Lines no longer tied to a PO (the PO was cleared or the supplier changed). */
export function unlinkLines(lines: readonly GoodsReceiptLineValues[]): GoodsReceiptLineValues[] {
  return lines.map((line) => ({ ...line, purchaseOrderLineId: null }));
}

/** The body of `POST` / `PATCH /purchase/receipts` (PATCH sends the full input). */
export function toGoodsReceiptInput(values: GoodsReceiptFormValues): GoodsReceiptInput {
  return {
    supplierId: values.supplierId,
    purchaseOrderId: values.purchaseOrderId === '' ? null : values.purchaseOrderId,
    documentDate: values.documentDate,
    warehouseId: values.warehouseId,
    supplierDocNo: values.supplierDocNo,
    notes: values.notes,
    lines: values.lines.map((line) => ({
      itemId: line.itemId,
      qty: line.qty,
      purchaseOrderLineId: line.purchaseOrderLineId,
      binId: binIdOrNull(line.binId),
    })),
  };
}
