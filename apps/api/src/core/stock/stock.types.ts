/**
 * Public types of the core stock service (stock-movement skill).
 */
import type { DocumentType } from '@erp/shared';

/**
 * The documents that move stock (stock-movement skill, "Which documents move stock"). Quotation,
 * orders, invoices and bills never do: stock leaves on the challan and arrives on the GRN.
 */
export const STOCK_DOCUMENT_TYPES = [
  'openingStock',
  'goodsReceipt',
  'purchaseReturn',
  'deliveryChallan',
  'salesReturn',
  'stockAdjustment',
  'stockTransfer',
  'dailyProduction',
] as const satisfies readonly DocumentType[];
export type StockDocumentType = (typeof STOCK_DOCUMENT_TYPES)[number];

export type StockDirection = 'IN' | 'OUT';

/** One stock movement of a document (a transfer line gives two: OUT of one warehouse, IN another). */
export interface StockLine {
  itemId: string;
  warehouseId: string;
  /**
   * The bin inside the warehouse: required when the warehouse uses bins, null / left out
   * otherwise. Checked for new lines (bin of that warehouse + company, active).
   */
  binId?: string | null;
  /** Request-body path of the bin field for errors. Default `<path>.binId`. */
  binPath?: string;
  /** Positive decimal string, up to 3 decimals, in the item's UOM (`"12.5"`). Never a float. */
  qty: string;
  direction: StockDirection;
  /** The document line this movement comes from (stored on the ledger row). */
  lineId?: string | null;
  /**
   * Request-body path of the line, used in field errors and shortage details (`lines.2`).
   * Default `lines.<index in this posting>`.
   */
  path?: string;
}

export interface StockPosting {
  documentType: StockDocumentType;
  documentId: string;
  /** The DOCUMENT date, `YYYY-MM-DD` (stock reports by date use it, not the save time). */
  postingDate: string;
  /** The signed-in user saving the document (from the session). */
  userId: string;
  lines: readonly StockLine[];
}

export interface StockReversal {
  documentType: StockDocumentType;
  documentId: string;
  /** The signed-in user editing or cancelling the document (from the session). */
  userId: string;
}

/** Stock on hand of one item in one warehouse (+ bin) after a posting (`numeric` text, 3 decimals). */
export interface StockBalance {
  itemId: string;
  warehouseId: string;
  binId: string | null;
  qty: string;
}

export interface StockPostingResult {
  /** Ledger rows written by this call. */
  ledgerRows: number;
  /** Stock on hand of every item + warehouse the call touched, after it (for low-stock checks). */
  balances: StockBalance[];
}

/**
 * One item + warehouse (+ bin) that would go below zero (`details.shortages` of
 * `insufficient_stock`).
 */
export interface StockShortage {
  itemId: string;
  itemCode: string;
  itemName: string;
  uom: string;
  warehouseId: string;
  warehouseCode: string;
  warehouseName: string;
  /** Null in a warehouse without bins. */
  binId: string | null;
  binCode: string | null;
  /** Stock on hand before this save (`numeric` text, 3 decimals). */
  available: string;
  /** Net quantity this save takes out of the item + warehouse (`numeric` text, 3 decimals). */
  requested: string;
  /** Request paths of the lines involved (empty for a reversal of already-saved lines). */
  paths: string[];
}
