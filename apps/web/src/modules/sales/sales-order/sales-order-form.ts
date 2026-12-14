/**
 * Sales order form values ⇄ API input, and quotation lines → order lines. Pure, unit-tested.
 *
 * The form holds what the user typed (text); the backend validates (`salesOrderInputSchema`),
 * including that a quotation is SENT and of the same customer and that a line's quotation line is
 * on it with the same item. Empty optional references (`''` from a combobox) are sent as `null`.
 */
import type { Quotation, SalesOrder, SalesOrderInput } from '@erp/shared';
import { LINE_FIELDS, type PricedLineValues } from '@/components/document/document-lines';

export interface SalesOrderLineValues extends PricedLineValues {
  /** The quotation line this line comes from; `null` for a line not on the quotation. */
  quotationLineId: string | null;
}

export interface SalesOrderFormValues {
  customerId: string;
  quotationId: string;
  documentDate: string;
  customerPoNo: string;
  customerPoDate: string;
  expectedDeliveryDate: string;
  paymentTermId: string;
  notes: string;
  lines: SalesOrderLineValues[];
}

/** Header fields (server error targets); lines are mapped by `documentFormErrors`. */
export const SALES_ORDER_HEADER_FIELDS = [
  'customerId',
  'quotationId',
  'documentDate',
  'customerPoNo',
  'customerPoDate',
  'expectedDeliveryDate',
  'paymentTermId',
  'notes',
] as const;

export const SALES_ORDER_LINE_FIELDS = LINE_FIELDS.priced;

/** Discount starts at `0`; rate and GST are filled per item (rate from its sale price). */
export function emptySalesOrderLine(): SalesOrderLineValues {
  return { itemId: '', qty: '', rate: '', discountPct: '0', gstRate: '', quotationLineId: null };
}

/** One order line per quotation line: same item, quantity, rate, discount and GST. */
export function linesFromQuotation(quotation: Quotation): SalesOrderLineValues[] {
  return quotation.lines.map((line) => ({
    itemId: line.item.id,
    qty: line.qty,
    rate: line.rate,
    discountPct: line.discountPct,
    gstRate: String(line.gstRate),
    quotationLineId: line.id,
  }));
}

/** A new order: dated `today`, one empty line; or filled from a quotation (customer, term, lines). */
export function emptySalesOrderValues(
  today: string,
  quotation: Quotation | null,
): SalesOrderFormValues {
  return {
    customerId: quotation?.customer.id ?? '',
    quotationId: quotation?.id ?? '',
    documentDate: today,
    customerPoNo: '',
    customerPoDate: '',
    expectedDeliveryDate: '',
    paymentTermId: quotation?.paymentTerm?.id ?? '',
    notes: '',
    lines: quotation === null ? [emptySalesOrderLine()] : linesFromQuotation(quotation),
  };
}

/** A saved draft as form values (edit). */
export function toSalesOrderFormValues(order: SalesOrder): SalesOrderFormValues {
  return {
    customerId: order.customer.id,
    quotationId: order.quotation?.id ?? '',
    documentDate: order.documentDate,
    customerPoNo: order.customerPoNo ?? '',
    customerPoDate: order.customerPoDate ?? '',
    expectedDeliveryDate: order.expectedDeliveryDate ?? '',
    paymentTermId: order.paymentTerm?.id ?? '',
    notes: order.notes ?? '',
    lines: order.lines.map((line) => ({
      itemId: line.item.id,
      qty: line.qty,
      rate: line.rate,
      discountPct: line.discountPct,
      gstRate: String(line.gstRate),
      quotationLineId: line.quotationLineId,
    })),
  };
}

/** Lines no longer tied to a quotation (the quotation was cleared or the customer changed). */
export function unlinkLines(lines: readonly SalesOrderLineValues[]): SalesOrderLineValues[] {
  return lines.map((line) => ({ ...line, quotationLineId: null }));
}

/** The body of `POST` / `PATCH /sales/orders` (PATCH sends the full input). */
export function toSalesOrderInput(values: SalesOrderFormValues): SalesOrderInput {
  return {
    customerId: values.customerId,
    quotationId: values.quotationId === '' ? null : values.quotationId,
    documentDate: values.documentDate,
    customerPoNo: values.customerPoNo,
    customerPoDate: values.customerPoDate,
    expectedDeliveryDate: values.expectedDeliveryDate,
    paymentTermId: values.paymentTermId === '' ? null : values.paymentTermId,
    notes: values.notes,
    lines: values.lines.map((line) => ({
      itemId: line.itemId,
      qty: line.qty,
      rate: line.rate,
      discountPct: line.discountPct,
      gstRate: line.gstRate,
      quotationLineId: line.quotationLineId,
    })),
  };
}
