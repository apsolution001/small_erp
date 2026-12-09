/**
 * Purchase order form values ⇄ API input. Pure, unit-tested.
 *
 * The form holds what the user typed (text); the backend validates (`purchaseOrderInputSchema`).
 * Only two shapes change on the way: an empty payment term (`''` from the combobox) is sent as
 * `null` (the contract's "no term"), and saved numbers come back as the text the form edits.
 */
import type { PurchaseOrder, PurchaseOrderInput } from '@erp/shared';
import { LINE_FIELDS, type PricedLineValues } from '@/components/document/document-lines';

export interface PurchaseOrderFormValues {
  supplierId: string;
  documentDate: string;
  expectedDate: string;
  paymentTermId: string;
  notes: string;
  lines: PricedLineValues[];
}

/** Header fields (server error targets); lines are mapped by `documentFormErrors`. */
export const PURCHASE_ORDER_HEADER_FIELDS = [
  'supplierId',
  'documentDate',
  'expectedDate',
  'paymentTermId',
  'notes',
] as const;

export const PURCHASE_ORDER_LINE_FIELDS = LINE_FIELDS.priced;

/** A new PO: dated `today`, one empty line. */
export function emptyPurchaseOrderValues(
  today: string,
  newLine: () => PricedLineValues,
): PurchaseOrderFormValues {
  return {
    supplierId: '',
    documentDate: today,
    expectedDate: '',
    paymentTermId: '',
    notes: '',
    lines: [newLine()],
  };
}

/** A saved draft as form values (edit). */
export function toPurchaseOrderFormValues(order: PurchaseOrder): PurchaseOrderFormValues {
  return {
    supplierId: order.supplier.id,
    documentDate: order.documentDate,
    expectedDate: order.expectedDate ?? '',
    paymentTermId: order.paymentTerm?.id ?? '',
    notes: order.notes ?? '',
    lines: order.lines.map((line) => ({
      itemId: line.item.id,
      qty: line.qty,
      rate: line.rate,
      discountPct: line.discountPct,
      gstRate: String(line.gstRate),
    })),
  };
}

/** The body of `POST` / `PATCH /purchase/orders` (PATCH sends the full input). */
export function toPurchaseOrderInput(values: PurchaseOrderFormValues): PurchaseOrderInput {
  return {
    supplierId: values.supplierId,
    documentDate: values.documentDate,
    expectedDate: values.expectedDate,
    paymentTermId: values.paymentTermId === '' ? null : values.paymentTermId,
    notes: values.notes,
    lines: values.lines.map((line) => ({
      itemId: line.itemId,
      qty: line.qty,
      rate: line.rate,
      discountPct: line.discountPct,
      gstRate: line.gstRate,
    })),
  };
}
