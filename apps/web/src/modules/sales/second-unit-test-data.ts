/**
 * An item counted in PCS and sold in BOX of 12, and a quotation and sales order with one line of
 * it, for the second-unit tests of the sales screens. The figures only add up per BOX: 2 BOX at
 * 120.00 per BOX is 240.00, while its 24 PCS at 120.00 would be 2,880.00.
 * Test-only: imported by `*.test.ts(x)` files, never by the app.
 */
import type { Quotation, SalesOrder } from '@erp/shared';
import { CONFIRMED_ORDER, DRAFT_ORDER, DRAFT_QUOTATION, SENT_QUOTATION } from './sales-test-data';

export const CLIP = {
  id: '1f2e3d4c-5b6a-4798-8a7b-6c5d4e3f2a1b',
  code: 'ITEM-0009',
  name: 'Pipe clip',
  uomCode: 'PCS',
  uomDecimals: 0,
};
export const BOX = { id: '2e3d4c5b-6a79-4887-9b6c-5d4e3f2a1b0c', code: 'BOX', decimals: 0 };

/** Unit part of an answer line entered in boxes, or in the item's main unit. */
export const IN_BOX = { enteredUom: BOX, uomFactor: '12.000' };
export const IN_PCS = {
  enteredUom: { id: '3d4c5b6a-7988-4776-8c5d-4e3f2a1b0c9d', code: 'PCS', decimals: 0 },
  uomFactor: '1.000',
};

/** What 2 BOX at 120.00 (or 24 PCS at 10.00), 10% off, 18% GST comes to. */
const AMOUNTS = {
  discountPct: '10.00',
  gstRate: 18,
  taxableAmount: '216.00',
  cgstAmount: '19.44',
  sgstAmount: '19.44',
  igstAmount: '0.00',
  lineTotal: '254.88',
};
export const CLIP_TOTALS = {
  taxMode: 'INTRA' as const,
  taxableTotal: '216.00',
  cgstTotal: '19.44',
  sgstTotal: '19.44',
  igstTotal: '0.00',
  grandTotal: '254.88',
};

const QUOTATION_LINE_ID = '4c5b6a79-8877-4665-9d4e-3f2a1b0c9d8e';
/** 2 BOX at 120.00 per BOX. */
export const BOX_LINE = {
  id: QUOTATION_LINE_ID,
  lineNo: 1,
  item: CLIP,
  qty: '24.000',
  enteredQty: '2.000',
  ...IN_BOX,
  rate: '120.00',
  ...AMOUNTS,
};
/** The same goods entered in the main unit: 24 PCS at 10.00 per PCS. */
export const PCS_LINE = {
  ...BOX_LINE,
  enteredQty: '24.000',
  ...IN_PCS,
  rate: '10.00',
};

export const SENT_BOX_QUOTATION: Quotation = {
  ...SENT_QUOTATION,
  ...CLIP_TOTALS,
  lines: [BOX_LINE],
};
export const DRAFT_BOX_QUOTATION: Quotation = {
  ...DRAFT_QUOTATION,
  ...CLIP_TOTALS,
  lines: [BOX_LINE],
};

const ORDER_LINK = {
  id: '5b6a7988-7766-4554-8e3f-2a1b0c9d8e7f',
  deliveredQty: '0.000',
  onDraftQty: '0.000',
  pendingQty: '24.000',
  quotationLineId: QUOTATION_LINE_ID,
};
/** 5 of its 24 PCS delivered. */
export const PARTLY_DELIVERED_BOX_ORDER: SalesOrder = {
  ...CONFIRMED_ORDER,
  ...CLIP_TOTALS,
  status: 'PARTLY_DELIVERED',
  lines: [{ ...BOX_LINE, ...ORDER_LINK, deliveredQty: '5.000', pendingQty: '19.000' }],
};
export const DRAFT_BOX_ORDER: SalesOrder = {
  ...DRAFT_ORDER,
  ...CLIP_TOTALS,
  lines: [{ ...BOX_LINE, ...ORDER_LINK }],
};
/** Made from the quotation in boxes, but entered in pieces. */
export const DRAFT_PCS_ORDER: SalesOrder = {
  ...DRAFT_BOX_ORDER,
  lines: [{ ...PCS_LINE, ...ORDER_LINK }],
};
