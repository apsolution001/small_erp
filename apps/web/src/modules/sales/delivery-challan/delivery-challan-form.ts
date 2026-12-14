/**
 * Delivery challan form values ⇄ API input, and SO pending lines → challan lines. Pure,
 * unit-tested.
 *
 * The form holds what the user typed; the backend validates (`deliveryChallanInputSchema`),
 * including that a line linked to an SO line does not deliver more than is pending there. An empty
 * sales order (`''` from the combobox) is sent as `null`.
 */
import type { DeliveryChallan, DeliveryChallanInput } from '@erp/shared';
import { LINE_FIELDS, type QtyLineValues } from '@/components/document/document-lines';
import { binIdOrNull } from '@/modules/inventory/bin/bin.api';
import type { SalesOrderPending } from './delivery-challan.api';

export interface DeliveryChallanLineValues extends QtyLineValues {
  /** The SO line this line delivers against; `null` for a line not on the SO. */
  salesOrderLineId: string | null;
  /** The bin the goods leave (`''` = none; only when the warehouse uses bins). */
  binId: string;
}

export interface DeliveryChallanFormValues {
  customerId: string;
  salesOrderId: string;
  documentDate: string;
  warehouseId: string;
  vehicleNo: string;
  transporter: string;
  notes: string;
  lines: DeliveryChallanLineValues[];
}

/** Header fields (server error targets); lines are mapped by `documentFormErrors`. */
export const DELIVERY_CHALLAN_HEADER_FIELDS = [
  'customerId',
  'salesOrderId',
  'documentDate',
  'warehouseId',
  'vehicleNo',
  'transporter',
  'notes',
] as const;

export const DELIVERY_CHALLAN_LINE_FIELDS = [...LINE_FIELDS.qty, 'binId'];

export function emptyDeliveryChallanLine(): DeliveryChallanLineValues {
  return { itemId: '', qty: '', salesOrderLineId: null, binId: '' };
}

/** One line per SO line still to deliver, with its whole pending quantity (the user can lower it). */
export function linesFromPending(pending: SalesOrderPending): DeliveryChallanLineValues[] {
  return pending.lines.map((line) => ({
    itemId: line.item.id,
    qty: line.pendingQty,
    salesOrderLineId: line.salesOrderLineId,
    binId: '',
  }));
}

/** A new challan: dated `today`, the only active warehouse if there is one, an SO's lines if given. */
export function emptyDeliveryChallanValues(
  today: string,
  warehouseId: string | null,
  pending: SalesOrderPending | null,
): DeliveryChallanFormValues {
  return {
    customerId: pending?.salesOrder.customer.id ?? '',
    salesOrderId: pending?.salesOrder.id ?? '',
    documentDate: today,
    warehouseId: warehouseId ?? '',
    vehicleNo: '',
    transporter: '',
    notes: '',
    lines: pending === null ? [emptyDeliveryChallanLine()] : linesFromPending(pending),
  };
}

/** A saved draft as form values (edit). */
export function toDeliveryChallanFormValues(challan: DeliveryChallan): DeliveryChallanFormValues {
  return {
    customerId: challan.customer.id,
    salesOrderId: challan.salesOrder?.id ?? '',
    documentDate: challan.documentDate,
    warehouseId: challan.warehouse.id,
    vehicleNo: challan.vehicleNo ?? '',
    transporter: challan.transporter ?? '',
    notes: challan.notes ?? '',
    lines: challan.lines.map((line) => ({
      itemId: line.item.id,
      qty: line.qty,
      salesOrderLineId: line.salesOrderLineId,
      binId: line.bin?.id ?? '',
    })),
  };
}

/** Lines no longer tied to an SO (the SO was cleared or the customer changed). */
export function unlinkLines(
  lines: readonly DeliveryChallanLineValues[],
): DeliveryChallanLineValues[] {
  return lines.map((line) => ({ ...line, salesOrderLineId: null }));
}

/** The body of `POST` / `PATCH /sales/delivery-challans` (PATCH sends the full input). */
export function toDeliveryChallanInput(values: DeliveryChallanFormValues): DeliveryChallanInput {
  return {
    customerId: values.customerId,
    salesOrderId: values.salesOrderId === '' ? null : values.salesOrderId,
    documentDate: values.documentDate,
    warehouseId: values.warehouseId,
    vehicleNo: values.vehicleNo,
    transporter: values.transporter,
    notes: values.notes,
    lines: values.lines.map((line) => ({
      itemId: line.itemId,
      qty: line.qty,
      salesOrderLineId: line.salesOrderLineId,
      binId: binIdOrNull(line.binId),
    })),
  };
}
