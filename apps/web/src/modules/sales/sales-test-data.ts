/**
 * One quotation and the sales order made from it, plus a session with the company's posting
 * settings, for the sales tests. Test-only: imported by `*.test.ts(x)` files, never by the app.
 */
import type {
  PermissionKey,
  Quotation,
  SalesOrder,
  SalesPosting,
  SessionResponse,
} from '@erp/shared';
import { testSession } from '@/components/document/document-screen-test-utils';

export const CUSTOMER = {
  id: '5b6c7d8e-9f0a-4b1c-8d2e-3f4a5b6c7d8e',
  code: 'CUST-0001',
  name: 'Pune Engineering',
  stateCode: '27',
};
export const OTHER_CUSTOMER_ID = '6c7d8e9f-0a1b-4c2d-8e3f-4a5b6c7d8e9f';
export const TERM = { id: '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b', name: 'Net 30' };

/** Unit part of an answer line entered in the item's main unit. */
export const IN_KG = {
  enteredUom: { id: '7c8d9e0f-1a2b-4c3d-8e4f-5a6b7c8d9e0f', code: 'KG', decimals: 3 },
  uomFactor: '1.000',
};
export const IN_NOS = {
  enteredUom: { id: '8d9e0f1a-2b3c-4d4e-9f5a-6b7c8d9e0f1a', code: 'NOS', decimals: 0 },
  uomFactor: '1.000',
};

const LINE = {
  id: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
  lineNo: 1,
  item: {
    id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f',
    code: 'ITEM-0001',
    name: 'Steel rod',
    uomCode: 'KG',
    uomDecimals: 3,
  },
  qty: '10.000',
  enteredQty: '10.000',
  ...IN_KG,
  rate: '150.00',
  discountPct: '5.00',
  gstRate: 18 as const,
  taxableAmount: '1425.00',
  cgstAmount: '128.25',
  sgstAmount: '128.25',
  igstAmount: '0.00',
  lineTotal: '1681.50',
};
const TOTALS = {
  taxMode: 'INTRA' as const,
  taxableTotal: '1425.00',
  cgstTotal: '128.25',
  sgstTotal: '128.25',
  igstTotal: '0.00',
  grandTotal: '1681.50',
};
const META = {
  notes: null,
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
  cancelledAt: null,
};

/** Sent, not used by a sales order, not editable (the company posts quotations). */
export const SENT_QUOTATION: Quotation = {
  ...META,
  id: '9e8d7c6b-5a49-4382-9716-05f4e3d2c1b0',
  number: 'QUO-1226-0007',
  documentDate: '2026-12-09',
  postedAt: '2026-12-09T11:00:00.000Z',
  status: 'SENT',
  customer: CUSTOMER,
  validUntil: null,
  paymentTerm: TERM,
  lead: null,
  salesOrder: null,
  editable: false,
  ...TOTALS,
  lines: [LINE],
};
export const DRAFT_QUOTATION: Quotation = {
  ...SENT_QUOTATION,
  id: '4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a',
  number: null,
  status: 'DRAFT',
  postedAt: null,
  editable: true,
};
export const CANCELLED_QUOTATION: Quotation = {
  ...SENT_QUOTATION,
  status: 'CANCELLED',
  cancelledAt: '2026-12-10T10:00:00.000Z',
};

/** Confirmed, made from `SENT_QUOTATION`, not editable (the company posts sales orders). */
export const CONFIRMED_ORDER: SalesOrder = {
  ...META,
  id: '6f7a8b9c-0d1e-4f2a-8b3c-4d5e6f7a8b9c',
  number: 'SOR-1226-0003',
  documentDate: '2026-12-10',
  postedAt: '2026-12-10T11:00:00.000Z',
  status: 'CONFIRMED',
  customer: CUSTOMER,
  quotation: { id: SENT_QUOTATION.id, number: 'QUO-1226-0007' },
  customerPoNo: null,
  customerPoDate: null,
  expectedDeliveryDate: null,
  paymentTerm: TERM,
  editable: false,
  ...TOTALS,
  lines: [
    {
      ...LINE,
      id: '2d3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a',
      deliveredQty: '0.000',
      onDraftQty: '0.000',
      pendingQty: '10.000',
      quotationLineId: LINE.id,
    },
  ],
};
export const DRAFT_ORDER: SalesOrder = {
  ...CONFIRMED_ORDER,
  id: '8b9c0d1e-2f3a-4b4c-8d5e-6f7a8b9c0d1e',
  number: null,
  status: 'DRAFT',
  postedAt: null,
  editable: true,
};
export const CANCELLED_ORDER: SalesOrder = {
  ...CONFIRMED_ORDER,
  status: 'CANCELLED',
  cancelledAt: '2026-12-11T10:00:00.000Z',
};

export const POSTING_ON: SalesPosting = {
  quotationPostingRequired: true,
  salesOrderPostingRequired: true,
};

/** A user of a company with these posting settings. */
export function postingSession(
  permissions: PermissionKey[],
  posting: Partial<SalesPosting> = {},
): SessionResponse {
  const session = testSession(permissions);
  return {
    ...session,
    company: { ...session.company, salesPosting: { ...POSTING_ON, ...posting } },
  };
}
