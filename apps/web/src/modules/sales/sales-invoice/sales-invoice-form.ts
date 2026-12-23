/**
 * Sales invoice form values ⇄ API input, and challan lines → invoice lines. Pure, unit-tested.
 *
 * The form holds what the user typed; the backend validates (`salesInvoiceInputSchema`),
 * including that each line bills no more than is left on its challan line. Every line comes from a
 * challan line (no invoice without a challan): choosing a challan appends its lines with the qty
 * left to invoice and the suggested price (the SO line's, else the item's sale price). Empty
 * optional references (`''` from a combobox) are sent as `null`; an empty due date is sent as
 * `''`, which the API fills from the payment term (invoice date + term days).
 */
import type { SalesInvoice, SalesInvoiceBillable, SalesInvoiceInput } from '@erp/shared';
import {
  prefillLineUnit,
  prefillRateValues,
  savedPricedValues,
} from '@/components/document/document-line-units';
import {
  emptyPricedLine,
  LINE_FIELDS,
  type PricedLineValues,
} from '@/components/document/document-lines';

export interface SalesInvoiceLineValues extends PricedLineValues {
  /** The challan line this line bills; `null` only on a line added by hand (the API refuses it). */
  deliveryChallanLineId: string | null;
}

export interface SalesInvoiceFormValues {
  customerId: string;
  deliveryChallanIds: string[];
  salesOrderId: string;
  documentDate: string;
  dueDate: string;
  paymentTermId: string;
  notes: string;
  lines: SalesInvoiceLineValues[];
}

/** Header fields (server error targets); lines are mapped by `documentFormErrors`. */
export const SALES_INVOICE_HEADER_FIELDS = [
  'customerId',
  'deliveryChallanIds',
  'salesOrderId',
  'documentDate',
  'dueDate',
  'paymentTermId',
  'notes',
] as const;

export const SALES_INVOICE_LINE_FIELDS = LINE_FIELDS.priced;

/**
 * Header error targets of a save: the fixed fields plus one per chosen challan, so a message for
 * `deliveryChallanIds.1` ("…is cancelled") shows next to that challan.
 */
export function salesInvoiceErrorHeader(challanCount: number): string[] {
  return [
    ...SALES_INVOICE_HEADER_FIELDS,
    ...Array.from({ length: challanCount }, (_, index) => `deliveryChallanIds[${String(index)}]`),
  ];
}

export function emptySalesInvoiceLine(): SalesInvoiceLineValues {
  return { ...emptyPricedLine(), deliveryChallanLineId: null };
}

/**
 * One invoice line per challan line with something left to invoice, linked to it: in the challan
 * line's unit when what is left is exact in it. The rate comes from the price before any conversion.
 */
export function linesFromBillable(billable: SalesInvoiceBillable): SalesInvoiceLineValues[] {
  return billable.lines
    .filter((line) => Number(line.billableQty) > 0)
    .map((line) => {
      const { qty, uomId, uomFactor } = prefillLineUnit(line, line.billableQty);
      const price = { rate: line.sourceRate, uomFactor: line.sourceUomFactor };
      return {
        itemId: line.item.id,
        qty,
        uomId,
        ...prefillRateValues(price, uomFactor),
        discountPct: line.discountPct,
        gstRate: String(line.gstRate),
        deliveryChallanLineId: line.deliveryChallanLineId,
      };
    });
}

/**
 * A new invoice dated `today`. Opened from a challan (`?deliveryChallanId=`): its customer (and
 * that customer's default `paymentTermId`, when known), its sales order and its lines left to
 * invoice; otherwise empty (lines come from the chosen challans).
 */
export function emptySalesInvoiceValues(
  today: string,
  fromChallan: SalesInvoiceBillable | null,
  paymentTermId?: string,
): SalesInvoiceFormValues {
  return {
    customerId: fromChallan?.deliveryChallan.customer.id ?? '',
    deliveryChallanIds: fromChallan === null ? [] : [fromChallan.deliveryChallan.id],
    salesOrderId: fromChallan?.deliveryChallan.salesOrder?.id ?? '',
    documentDate: today,
    dueDate: '',
    paymentTermId: paymentTermId ?? '',
    notes: '',
    lines: fromChallan === null ? [] : linesFromBillable(fromChallan),
  };
}

/** A saved draft as form values (edit). */
export function toSalesInvoiceFormValues(invoice: SalesInvoice): SalesInvoiceFormValues {
  return {
    customerId: invoice.customer.id,
    deliveryChallanIds: invoice.deliveryChallans.map((challan) => challan.id),
    salesOrderId: invoice.salesOrder?.id ?? '',
    documentDate: invoice.documentDate,
    dueDate: invoice.dueDate ?? '',
    paymentTermId: invoice.paymentTerm?.id ?? '',
    notes: invoice.notes ?? '',
    lines: invoice.lines.map((line) => ({
      ...savedPricedValues(line),
      deliveryChallanLineId: line.deliveryChallanLineId,
    })),
  };
}

/** The body of `POST` / `PATCH /sales/invoices` (PATCH sends the full input). */
export function toSalesInvoiceInput(values: SalesInvoiceFormValues): SalesInvoiceInput {
  return {
    customerId: values.customerId,
    deliveryChallanIds: values.deliveryChallanIds,
    salesOrderId: values.salesOrderId === '' ? null : values.salesOrderId,
    documentDate: values.documentDate,
    dueDate: values.dueDate,
    paymentTermId: values.paymentTermId === '' ? null : values.paymentTermId,
    notes: values.notes,
    lines: values.lines.map((line) => ({
      itemId: line.itemId,
      qty: line.qty,
      uomId: line.uomId,
      rate: line.rate,
      discountPct: line.discountPct,
      gstRate: line.gstRate,
      // A hand-added line has no challan line: sent as '' so the API names the line's problem.
      deliveryChallanLineId: line.deliveryChallanLineId ?? '',
    })),
  };
}

/** A line nothing has been typed into. */
export function isBlankLine(line: SalesInvoiceLineValues): boolean {
  return (
    line.deliveryChallanLineId === null &&
    line.itemId === '' &&
    line.qty.trim() === '' &&
    line.rate.trim() === ''
  );
}

/**
 * The lines after a challan is added: blank lines dropped, the challan's lines appended unless a
 * line for that challan line is already there.
 */
export function addChallanLines(
  current: readonly SalesInvoiceLineValues[],
  added: readonly SalesInvoiceLineValues[],
): SalesInvoiceLineValues[] {
  const kept = current.filter((line) => !isBlankLine(line));
  const linked = new Set(
    kept.map((line) => line.deliveryChallanLineId).filter((id) => id !== null),
  );
  return [
    ...kept,
    ...added.filter(
      (line) => line.deliveryChallanLineId === null || !linked.has(line.deliveryChallanLineId),
    ),
  ];
}

/** The lines after a challan is removed: the lines taken from it go. */
export function removeChallanLines(
  current: readonly SalesInvoiceLineValues[],
  challanLineIds: ReadonlySet<string>,
): SalesInvoiceLineValues[] {
  return current.filter(
    (line) =>
      line.deliveryChallanLineId === null || !challanLineIds.has(line.deliveryChallanLineId),
  );
}

/**
 * The sales order to preselect from the chosen challans: theirs when they all name the same one,
 * else none.
 */
export function commonSalesOrderId(
  challans: readonly Pick<SalesInvoiceBillable['deliveryChallan'], 'salesOrder'>[],
): string {
  const ids = new Set(challans.map((challan) => challan.salesOrder?.id ?? ''));
  const [only] = ids;
  return ids.size === 1 && only !== undefined ? only : '';
}
