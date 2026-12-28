/**
 * Purchase bill form values ⇄ API input, and GRN lines → bill lines. Pure, unit-tested.
 *
 * The form holds what the user typed; the backend validates (`purchaseBillInputSchema`), including
 * that a line linked to a GRN line bills no more than is left on it. Empty optional references
 * (`''` from a combobox) are sent as `null`; an empty due date is sent as `''`, which the API fills
 * from the payment term (supplier bill date + term days).
 */
import {
  remainingQty,
  type GoodsReceipt,
  type Item,
  type PurchaseBill,
  type PurchaseBillInput,
  type PurchaseOrder,
} from '@erp/shared';
import {
  MAIN_UNIT_FACTOR,
  prefillLineUnit,
  prefillRateValues,
  savedPricedValues,
  type RateBasis,
} from '@/components/document/document-line-units';
import {
  emptyPricedLine,
  LINE_FIELDS,
  type PricedLineValues,
} from '@/components/document/document-lines';

export interface PurchaseBillLineValues extends PricedLineValues {
  /** The GRN line this line bills; `null` for a line not taken from a GRN. */
  goodsReceiptLineId: string | null;
}

export interface PurchaseBillFormValues {
  supplierId: string;
  purchaseOrderId: string;
  goodsReceiptIds: string[];
  supplierBillNo: string;
  supplierBillDate: string;
  documentDate: string;
  dueDate: string;
  paymentTermId: string;
  notes: string;
  lines: PurchaseBillLineValues[];
}

/** Header fields (server error targets); lines are mapped by `documentFormErrors`. */
export const PURCHASE_BILL_HEADER_FIELDS = [
  'supplierId',
  'purchaseOrderId',
  'goodsReceiptIds',
  'supplierBillNo',
  'supplierBillDate',
  'documentDate',
  'dueDate',
  'paymentTermId',
  'notes',
] as const;

export const PURCHASE_BILL_LINE_FIELDS = LINE_FIELDS.priced;

/**
 * Header error targets of a save: the fixed fields plus one per chosen GRN, so a message for
 * `goodsReceiptIds.1` ("…is cancelled") shows next to that GRN.
 */
export function purchaseBillErrorHeader(goodsReceiptCount: number): string[] {
  return [
    ...PURCHASE_BILL_HEADER_FIELDS,
    ...Array.from({ length: goodsReceiptCount }, (_, index) => `goodsReceiptIds[${String(index)}]`),
  ];
}

export function emptyPurchaseBillLine(): PurchaseBillLineValues {
  return { ...emptyPricedLine(), goodsReceiptLineId: null };
}

/** A new bill: dated `today`, one empty line. The supplier's bill date is typed by the user. */
export function emptyPurchaseBillValues(today: string): PurchaseBillFormValues {
  return {
    supplierId: '',
    purchaseOrderId: '',
    goodsReceiptIds: [],
    supplierBillNo: '',
    supplierBillDate: '',
    documentDate: today,
    dueDate: '',
    paymentTermId: '',
    notes: '',
    lines: [emptyPurchaseBillLine()],
  };
}

/** A saved draft as form values (edit). */
export function toPurchaseBillFormValues(bill: PurchaseBill): PurchaseBillFormValues {
  return {
    supplierId: bill.supplier.id,
    purchaseOrderId: bill.purchaseOrder?.id ?? '',
    goodsReceiptIds: bill.goodsReceipts.map((receipt) => receipt.id),
    supplierBillNo: bill.supplierBillNo,
    supplierBillDate: bill.supplierBillDate,
    documentDate: bill.documentDate,
    dueDate: bill.dueDate ?? '',
    paymentTermId: bill.paymentTerm?.id ?? '',
    notes: bill.notes ?? '',
    lines: bill.lines.map((line) => ({
      ...savedPricedValues(line),
      goodsReceiptLineId: line.goodsReceiptLineId,
    })),
  };
}

/** The body of `POST` / `PATCH /purchase/bills` (PATCH sends the full input). */
export function toPurchaseBillInput(values: PurchaseBillFormValues): PurchaseBillInput {
  return {
    supplierId: values.supplierId,
    purchaseOrderId: values.purchaseOrderId === '' ? null : values.purchaseOrderId,
    goodsReceiptIds: values.goodsReceiptIds,
    supplierBillNo: values.supplierBillNo,
    supplierBillDate: values.supplierBillDate,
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
      goodsReceiptLineId: line.goodsReceiptLineId,
    })),
  };
}

// ---------- lines from a goods receipt ----------

/** Rate (with the unit it is per), discount % and GST % to copy onto a line taken from a GRN. */
export interface LinePrice extends RateBasis {
  readonly discountPct: string;
  readonly gstRate: string;
}

/** The price of the PO line a GRN line was received against. */
export function priceFromOrderLine(line: PurchaseOrder['lines'][number]): LinePrice {
  return {
    rate: line.rate,
    uomFactor: line.uomFactor,
    discountPct: line.discountPct,
    gstRate: String(line.gstRate),
  };
}

/** The item master's purchase price and GST rate, no discount (a GRN line without a PO line). */
export function priceFromItem(item: Pick<Item, 'purchasePrice' | 'gstRate'>): LinePrice {
  return {
    rate: item.purchasePrice,
    uomFactor: MAIN_UNIT_FACTOR,
    discountPct: '0',
    gstRate: String(item.gstRate),
  };
}

/**
 * One bill line per GRN line, linked to it, with received − returned as its quantity: in the GRN
 * line's unit when exact in it, else in the main unit. A line returned in full is left out. The user
 * can lower the quantity; the API also takes off what other posted bills hold. `priceOf` gives the
 * price per GRN line id, converted to that unit; without one the rate and GST are left for the user.
 */
export function linesFromReceipt(
  receipt: Pick<GoodsReceipt, 'lines'>,
  priceOf: ReadonlyMap<string, LinePrice>,
): PurchaseBillLineValues[] {
  return receipt.lines.flatMap((line) => {
    const kept = remainingQty(line.qty, line.returnedQty);
    if (kept === null) return [];
    const price = priceOf.get(line.id);
    const { qty, uomId, uomFactor } = prefillLineUnit(line, kept);
    return {
      itemId: line.item.id,
      qty,
      uomId,
      ...(price === undefined
        ? { rate: '', rateBasis: null }
        : prefillRateValues({ rate: price.rate, uomFactor: price.uomFactor }, uomFactor)),
      discountPct: price?.discountPct ?? '0',
      gstRate: price?.gstRate ?? '',
      goodsReceiptLineId: line.id,
    };
  });
}

/** A line nothing has been typed into (the new bill's first line). */
export function isBlankLine(line: PurchaseBillLineValues): boolean {
  return (
    line.goodsReceiptLineId === null &&
    line.itemId === '' &&
    line.qty.trim() === '' &&
    line.rate.trim() === ''
  );
}

/**
 * The lines after a GRN is added: blank lines dropped, the GRN's lines appended unless a line for
 * that GRN line is already there. With nothing to add, an empty bill keeps one blank line.
 */
export function addReceiptLines(
  current: readonly PurchaseBillLineValues[],
  added: readonly PurchaseBillLineValues[],
): PurchaseBillLineValues[] {
  const kept = current.filter((line) => !isBlankLine(line));
  const linked = new Set(kept.map((line) => line.goodsReceiptLineId).filter((id) => id !== null));
  const lines = [
    ...kept,
    ...added.filter(
      (line) => line.goodsReceiptLineId === null || !linked.has(line.goodsReceiptLineId),
    ),
  ];
  return lines.length > 0 ? lines : [emptyPurchaseBillLine()];
}

/** The lines after a GRN is removed: its linked lines go; an empty bill keeps one blank line. */
export function removeReceiptLines(
  current: readonly PurchaseBillLineValues[],
  receiptLineIds: ReadonlySet<string>,
): PurchaseBillLineValues[] {
  const kept = current.filter(
    (line) => line.goodsReceiptLineId === null || !receiptLineIds.has(line.goodsReceiptLineId),
  );
  return kept.length > 0 ? kept : [emptyPurchaseBillLine()];
}

/** Lines no longer tied to a GRN (the supplier changed, so its GRNs no longer apply). */
export function unlinkBillLines(
  lines: readonly PurchaseBillLineValues[],
): PurchaseBillLineValues[] {
  return lines.map((line) => ({ ...line, goodsReceiptLineId: null }));
}
