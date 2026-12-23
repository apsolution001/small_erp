/**
 * One purchase of nails in boxes of 12 (`line-unit-test-data.ts`): PO, GRN, bill and return, each
 * with one line in boxes. Test-only: imported by `*.test.tsx` files, never by the app.
 */
import type { GoodsReceipt, PurchaseBill, PurchaseOrder, PurchaseReturn } from '@erp/shared';
import { TWO_BOXES } from '@/components/document/line-unit-test-data';

const SUPPLIER = {
  id: '5b6c7d8e-9f0a-4b1c-8d2e-3f4a5b6c7d8e',
  code: 'SUP-0001',
  name: 'Steel Traders',
  stateCode: '27',
};
export const WAREHOUSE = {
  id: '6c7d8e9f-0a1b-4c2d-9e3f-4a5b6c7d8e9f',
  code: 'MAIN',
  name: 'Main store',
};

const DRAFT = {
  documentDate: '2026-12-09',
  notes: null,
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
  cancelledAt: null,
  supplier: SUPPLIER,
};
const POSTED_AT = '2026-12-09T11:00:00.000Z';

/** 2 boxes at 100.00 per box, 18% GST. */
const PRICE = {
  rate: '100.00',
  discountPct: '0.00',
  gstRate: 18,
  taxableAmount: '200.00',
  cgstAmount: '18.00',
  sgstAmount: '18.00',
  igstAmount: '0.00',
  lineTotal: '236.00',
};
const TOTALS = {
  taxMode: 'INTRA' as const,
  taxableTotal: '200.00',
  cgstTotal: '18.00',
  sgstTotal: '18.00',
  igstTotal: '0.00',
  grandTotal: '236.00',
};

export const PO_LINE_ID = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
export const GRN_LINE_ID = '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d';

export const BOX_ORDER: PurchaseOrder = {
  ...DRAFT,
  ...TOTALS,
  id: '9e8d7c6b-5a49-4382-9716-05f4e3d2c1b0',
  number: 'POR-1226-0007',
  editable: false,
  postedAt: POSTED_AT,
  status: 'PARTLY_RECEIVED',
  expectedDate: null,
  paymentTerm: null,
  lines: [
    {
      ...TWO_BOXES,
      ...PRICE,
      id: PO_LINE_ID,
      lineNo: 1,
      receivedQty: '12.000',
      pendingQty: '12.000',
    },
  ],
};
export const BOX_ORDER_DRAFT: PurchaseOrder = {
  ...BOX_ORDER,
  number: null,
  editable: true,
  postedAt: null,
  status: 'DRAFT',
};

export const BOX_RECEIPT: GoodsReceipt = {
  ...DRAFT,
  id: '4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a',
  number: 'GRN-1226-0003',
  postedAt: POSTED_AT,
  status: 'POSTED',
  purchaseOrder: { id: BOX_ORDER.id, number: 'POR-1226-0007' },
  warehouse: WAREHOUSE,
  supplierDocNo: null,
  lines: [
    {
      ...TWO_BOXES,
      id: GRN_LINE_ID,
      lineNo: 1,
      bin: null,
      returnedQty: '0.000',
      purchaseOrderLineId: PO_LINE_ID,
    },
  ],
};
export const BOX_RECEIPT_DRAFT: GoodsReceipt = {
  ...BOX_RECEIPT,
  number: null,
  postedAt: null,
  status: 'DRAFT',
};

export const BOX_BILL: PurchaseBill = {
  ...DRAFT,
  ...TOTALS,
  id: 'b1c2d3e4-f5a6-4b7c-8d9e-0f1a2b3c4d5e',
  number: null,
  postedAt: null,
  status: 'DRAFT',
  purchaseOrder: { id: BOX_ORDER.id, number: 'POR-1226-0007' },
  goodsReceipts: [{ id: BOX_RECEIPT.id, number: 'GRN-1226-0003' }],
  supplierBillNo: 'ST/4471',
  supplierBillDate: '2026-12-08',
  dueDate: null,
  paymentTerm: null,
  paidAmount: '0.00',
  balance: '236.00',
  paymentStatus: 'UNPAID',
  lines: [
    {
      ...TWO_BOXES,
      ...PRICE,
      id: 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f',
      lineNo: 1,
      goodsReceiptLineId: GRN_LINE_ID,
    },
  ],
};

export const BOX_RETURN: PurchaseReturn = {
  ...DRAFT,
  id: 'e1f2a3b4-c5d6-4e7f-8a9b-0c1d2e3f4a5b',
  number: null,
  postedAt: null,
  status: 'DRAFT',
  goodsReceipt: { id: BOX_RECEIPT.id, number: 'GRN-1226-0003' },
  warehouse: WAREHOUSE,
  reason: 'Rusted',
  lines: [
    {
      ...TWO_BOXES,
      id: 'f1a2b3c4-d5e6-4f7a-8b9c-0d1e2f3a4b5c',
      lineNo: 1,
      bin: null,
      goodsReceiptLineId: GRN_LINE_ID,
    },
  ],
};
