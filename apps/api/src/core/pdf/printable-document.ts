/**
 * The one shape every printed business document is mapped into (PO now; sales invoice, delivery
 * challan later). A document feature writes ONE mapping function from its own rows to a
 * `PrintableDocument`; the layout (`templates/tax-document.template.ts`) and the renderer are
 * shared, so every PDF looks the same and gets every fix at once.
 *
 * All values are the API's own strings (decimal text, `YYYY-MM-DD`), already loaded inside the
 * session company's tenant transaction. Nothing here carries a company id: the data is the
 * session company's by construction.
 */
import type { GstTotals, TaxMode } from '@erp/shared';

/** An image already in memory (the company logo), embedded as a data URI. */
export interface PrintImage {
  bytes: Uint8Array;
  contentType: 'image/png' | 'image/jpeg' | 'image/webp';
}

/** The issuing company: the header of every document. */
export interface PrintCompany {
  name: string;
  gstin: string | null;
  pan: string | null;
  address: string | null;
  city: string | null;
  stateCode: string | null;
  pincode: string | null;
  phone: string | null;
  email: string | null;
  logo: PrintImage | null;
}

/** A party block (supplier, bill to, ship to). */
export interface PrintParty {
  /** Block heading, e.g. "Supplier", "Bill to". */
  heading: string;
  name: string;
  code: string | null;
  gstin: string | null;
  address: string | null;
  city: string | null;
  stateCode: string | null;
  pincode: string | null;
  phone: string | null;
  email: string | null;
}

/** One "label: value" row of the document details (number, dates, payment term…). */
export interface PrintDetail {
  label: string;
  /** Null or empty → the row is left out. */
  value: string | null;
}

interface PrintLineBase {
  lineNo: number;
  itemCode: string;
  itemName: string;
  hsnCode: string | null;
  /** As entered, in `uomCode`: the unit the rate is per (a line in boxes prints boxes). */
  qty: string;
  uomCode: string;
  uomDecimals: number;
}

/** A priced line (PO, invoice): amounts as computed and stored by `@erp/shared` core/gst.ts. */
export interface PricedPrintLine extends PrintLineBase {
  rate: string;
  discountPct: string;
  gstRate: string;
  taxableAmount: string;
  cgstAmount: string;
  sgstAmount: string;
  igstAmount: string;
  lineTotal: string;
}

/** A quantity-only line (delivery challan). */
export type QuantityPrintLine = PrintLineBase;

export type PrintBody =
  | { kind: 'priced'; taxMode: TaxMode; lines: PricedPrintLine[]; totals: GstTotals }
  | { kind: 'quantity'; lines: QuantityPrintLine[] };

export interface PrintableDocument {
  /** "Purchase Order", "Tax Invoice", "Delivery Challan". */
  title: string;
  /** The document number; null for a draft. */
  number: string | null;
  /**
   * Printed across every page when the document is not a valid, issued one (e.g. "DRAFT",
   * "CANCELLED"); null for a normal print.
   */
  watermark: string | null;
  company: PrintCompany;
  parties: PrintParty[];
  details: PrintDetail[];
  body: PrintBody;
  notes: string | null;
  /** Under the signature line, e.g. "Authorised signatory". */
  signatureLabel: string;
}

/** A rendered document, ready for `sendPdf(reply, fileName, bytes)`. */
export interface PrintedPdf {
  fileName: string;
  bytes: Buffer;
}
