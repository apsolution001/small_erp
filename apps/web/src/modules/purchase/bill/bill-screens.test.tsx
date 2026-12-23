/**
 * Purchase bill screens without a browser (pages rendered to HTML, cache pre-filled), the form
 * value mapping, GRN lines → bill lines and the PO dropdown.
 */
import type { GoodsReceipt, Item, PurchaseBill, PurchaseOrder } from '@erp/shared';
import { QueryClient } from '@tanstack/react-query';
import type { RouteObject } from 'react-router';
import { describe, expect, it } from 'vitest';
import { defaultListState } from '@/components/data-table/list-state';
import { todayIso } from '@/components/document/document-format';
import { toDocumentListQuery } from '@/components/document/document-list';
import { renderPage, testSession } from '@/components/document/document-screen-test-utils';
import { inMainUnit } from '@/components/document/line-unit-test-data';
import { itemApi } from '@/modules/masters/item/item.api';
import { goodsReceiptQuery, purchaseBillApi, purchaseOrderQuery } from './bill.api';
import {
  addReceiptLines,
  emptyPurchaseBillLine,
  emptyPurchaseBillValues,
  linesFromReceipt,
  purchaseBillErrorHeader,
  removeReceiptLines,
  toPurchaseBillFormValues,
  toPurchaseBillInput,
  unlinkBillLines,
} from './bill-form';
import { toBillOrderOptions } from './bill-order-options';
import { fetchReceiptLines } from './bill-receipt-lines';
import { PurchaseBillCreatePage, PurchaseBillEditPage } from './PurchaseBillFormPage';
import { PurchaseBillListPage } from './PurchaseBillListPage';
import { PurchaseBillViewPage } from './PurchaseBillViewPage';

const SUPPLIER = {
  id: '5b6c7d8e-9f0a-4b1c-8d2e-3f4a5b6c7d8e',
  code: 'SUP-0001',
  name: 'Steel Traders',
  stateCode: '27',
};
const WAREHOUSE = { id: '6c7d8e9f-0a1b-4c2d-9e3f-4a5b6c7d8e9f', code: 'MAIN', name: 'Main store' };
const ROD = {
  id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f',
  code: 'ITEM-0001',
  name: 'Steel rod',
  uomCode: 'KG',
  uomDecimals: 3,
};
const BOLT = {
  id: '2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e',
  code: 'ITEM-0002',
  name: 'Bolt',
  uomCode: 'NOS',
  uomDecimals: 0,
};
const PO_ID = '9e8d7c6b-5a49-4382-9716-05f4e3d2c1b0';
const PO_LINE_ID = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const GRN_ID = '4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a';
const GRN_ROD_LINE = '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d';
const GRN_BOLT_LINE = '8a9b0c1d-2e3f-4a4b-9c5d-6e7f8a9b0c1d';
const TERM = { id: '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b', name: 'Net 30' };

const RECEIPT: GoodsReceipt = {
  id: GRN_ID,
  number: 'GRN-1226-0003',
  documentDate: '2026-12-08',
  notes: null,
  createdAt: '2026-12-08T10:00:00.000Z',
  updatedAt: '2026-12-08T10:00:00.000Z',
  postedAt: '2026-12-08T11:00:00.000Z',
  cancelledAt: null,
  status: 'POSTED',
  supplier: SUPPLIER,
  purchaseOrder: { id: PO_ID, number: 'POR-1226-0007' },
  warehouse: WAREHOUSE,
  supplierDocNo: null,
  lines: [
    {
      id: GRN_ROD_LINE,
      lineNo: 1,
      ...inMainUnit(ROD, '4.000'),
      bin: null,
      returnedQty: '0.000',
      purchaseOrderLineId: PO_LINE_ID,
    },
    {
      id: GRN_BOLT_LINE,
      lineNo: 2,
      ...inMainUnit(BOLT, '10.000'),
      bin: null,
      returnedQty: '0.000',
      purchaseOrderLineId: null,
    },
  ],
};

const ORDER: PurchaseOrder = {
  editable: false,
  id: PO_ID,
  number: 'POR-1226-0007',
  documentDate: '2026-12-05',
  notes: null,
  createdAt: '2026-12-05T10:00:00.000Z',
  updatedAt: '2026-12-05T10:00:00.000Z',
  postedAt: '2026-12-05T11:00:00.000Z',
  cancelledAt: null,
  status: 'PARTLY_RECEIVED',
  supplier: SUPPLIER,
  expectedDate: null,
  paymentTerm: null,
  taxMode: 'INTRA',
  taxableTotal: '900.00',
  cgstTotal: '81.00',
  sgstTotal: '81.00',
  igstTotal: '0.00',
  grandTotal: '1062.00',
  lines: [
    {
      id: PO_LINE_ID,
      lineNo: 1,
      ...inMainUnit(ROD, '10.000'),
      receivedQty: '4.000',
      pendingQty: '6.000',
      rate: '90.00',
      discountPct: '5.00',
      gstRate: 18,
      taxableAmount: '855.00',
      cgstAmount: '76.95',
      sgstAmount: '76.95',
      igstAmount: '0.00',
      lineTotal: '1008.90',
    },
  ],
};

const BOLT_ITEM: Item = {
  id: BOLT.id,
  code: BOLT.code,
  name: BOLT.name,
  itemType: 'RM',
  isSales: true,
  isPurchase: true,
  uom: { id: 'aa9b0c1d-2e3f-4a4b-9c5d-6e7f8a9b0c1d', code: 'NOS', name: 'Numbers', decimals: 0 },
  hsnCode: null,
  gstRate: 12,
  salePrice: '0.00',
  purchasePrice: '2.50',
  reorderLevel: '0.000',
  maxStockLevel: '0.000',
  description: null,
  taxType: 'TAXABLE',
  defaultSupplier: null,
  minOrderQty: '0.000',
  leadTimeDays: 0,
  defaultWarehouse: null,
  brand: null,
  partNumber: null,
  size: null,
  materialGrade: null,
  weightPerUnit: '0.000',
  barcode: null,
  secondUom: null,
  secondUomFactor: null,
  photoUpdatedAt: null,
  isActive: true,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
};

const POSTED: PurchaseBill = {
  id: 'b1c2d3e4-f5a6-4b7c-8d9e-0f1a2b3c4d5e',
  number: 'PBL-1226-0002',
  documentDate: '2026-12-09',
  notes: 'Checked against GRN',
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
  postedAt: '2026-12-09T11:00:00.000Z',
  cancelledAt: null,
  status: 'POSTED',
  supplier: SUPPLIER,
  purchaseOrder: { id: PO_ID, number: 'POR-1226-0007' },
  goodsReceipts: [{ id: GRN_ID, number: 'GRN-1226-0003' }],
  supplierBillNo: 'ST/4471',
  supplierBillDate: '2026-12-08',
  dueDate: '2027-01-07',
  paymentTerm: TERM,
  taxMode: 'INTRA',
  taxableTotal: '342.00',
  cgstTotal: '30.78',
  sgstTotal: '30.78',
  igstTotal: '0.00',
  grandTotal: '403.56',
  paidAmount: '0.00',
  balance: '403.56',
  paymentStatus: 'UNPAID',
  lines: [
    {
      id: 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f',
      lineNo: 1,
      ...inMainUnit(ROD, '4.000'),
      rate: '90.00',
      discountPct: '5.00',
      gstRate: 18,
      taxableAmount: '342.00',
      cgstAmount: '30.78',
      sgstAmount: '30.78',
      igstAmount: '0.00',
      lineTotal: '403.56',
      goodsReceiptLineId: GRN_ROD_LINE,
    },
  ],
};
const DRAFT: PurchaseBill = {
  ...POSTED,
  id: 'd1e2f3a4-b5c6-4d7e-8f9a-0b1c2d3e4f5a',
  number: null,
  status: 'DRAFT',
  postedAt: null,
};

const withRecord = (bill: PurchaseBill) => (client: QueryClient) => {
  client.setQueryData(purchaseBillApi.keys.detail(bill.id), bill);
};

const BILL_PERMISSIONS = [
  'purchase.bill.view',
  'purchase.bill.edit',
  'purchase.bill.post',
  'purchase.bill.cancel',
] as const;

describe('Purchase bill list page', () => {
  const routes: RouteObject[] = [{ path: '/purchase/bills', element: <PurchaseBillListPage /> }];

  it('shows number, date, supplier, supplier bill no., due date, status and total', () => {
    const html = renderPage('/purchase/bills', testSession([], true), routes, (client) => {
      client.setQueryData(purchaseBillApi.keys.list(toDocumentListQuery(defaultListState())), {
        items: [POSTED, { ...DRAFT, dueDate: null }],
        total: 2,
        page: 1,
        pageSize: 50,
      });
    });
    expect(html).toContain('PBL-1226-0002');
    expect(html).toContain('Draft');
    expect(html).toContain('09 Dec 2026');
    expect(html).toContain('Steel Traders');
    expect(html).toContain('ST/4471');
    expect(html).toContain('07 Jan 2027');
    expect(html).toContain('Posted');
    expect(html).toContain('403.56');
    expect(html).toContain('New purchase bill');
    expect(html).toContain('aria-label="Status"');
    expect(html).toContain('aria-label="From date"');
  });
});

describe('Purchase bill view page', () => {
  const routes: RouteObject[] = [
    { path: '/purchase/bills/:id', element: <PurchaseBillViewPage /> },
  ];

  it('shows a posted bill with links to its PO and GRNs, the server totals and Cancel', () => {
    const html = renderPage(
      `/purchase/bills/${POSTED.id}`,
      testSession([...BILL_PERMISSIONS, 'purchase.order.view', 'purchase.receipt.view']),
      routes,
      withRecord(POSTED),
    );
    expect(html).toContain('PBL-1226-0002');
    expect(html).toContain('ST/4471');
    expect(html).toContain('07 Jan 2027');
    expect(html).toContain('Net 30');
    expect(html).toContain(`href="/purchase/orders/${PO_ID}"`);
    expect(html).toContain(`href="/purchase/receipts/${GRN_ID}"`);
    expect(html).toContain('4.000 KG');
    expect(html).toContain('CGST');
    expect(html).toContain('403.56');
    expect(html).toContain('Cancel document');
    expect(html).not.toContain(`/purchase/bills/${POSTED.id}/edit`);
  });

  it('shows PO and GRN numbers as text without their view rights', () => {
    const html = renderPage(
      `/purchase/bills/${POSTED.id}`,
      testSession([...BILL_PERMISSIONS]),
      routes,
      withRecord(POSTED),
    );
    expect(html).toContain('POR-1226-0007');
    expect(html).toContain('GRN-1226-0003');
    expect(html).not.toContain(`href="/purchase/orders/${PO_ID}"`);
    expect(html).not.toContain(`href="/purchase/receipts/${GRN_ID}"`);
  });

  it('offers Edit, Delete and Post on a draft', () => {
    const html = renderPage(
      `/purchase/bills/${DRAFT.id}`,
      testSession([...BILL_PERMISSIONS]),
      routes,
      withRecord(DRAFT),
    );
    expect(html).toContain('Draft purchase bill');
    expect(html).toContain('Given when posted');
    expect(html).toContain(`href="/purchase/bills/${DRAFT.id}/edit"`);
    expect(html).toContain('Delete');
    expect(html).toContain('Post');
    expect(html).not.toContain('Cancel document');
  });
});

describe('Purchase bill form page', () => {
  it('opens dated today with the header fields, priced lines and a totals preview', () => {
    const html = renderPage('/purchase/bills/new', testSession([], true), [
      { path: '/purchase/bills/new', element: <PurchaseBillCreatePage /> },
    ]);
    expect(html).toContain('New purchase bill');
    for (const id of [
      'supplierId',
      'purchaseOrderId',
      'goodsReceiptIds',
      'supplierBillNo',
      'supplierBillDate',
      'documentDate',
      'dueDate',
      'paymentTermId',
      'notes',
      'lines[0].itemId',
      'lines[0].qty',
      'lines[0].rate',
      'lines[0].discountPct',
      'lines[0].gstRate',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain(`value="${todayIso()}"`);
    expect(html).toContain('set it from the payment term');
    expect(html).toContain('Choose the supplier first.');
    expect(html).toContain('Grand total (preview)');
  });

  it('refuses to edit a posted bill and opens a draft with its values, GRN and linked line', () => {
    const editRoutes: RouteObject[] = [
      { path: '/purchase/bills/:id/edit', element: <PurchaseBillEditPage /> },
    ];
    const posted = renderPage(
      `/purchase/bills/${POSTED.id}/edit`,
      testSession([], true),
      editRoutes,
      withRecord(POSTED),
    );
    expect(posted).toContain('can&#x27;t be edited');

    const draft = renderPage(
      `/purchase/bills/${DRAFT.id}/edit`,
      testSession([], true),
      editRoutes,
      (client) => {
        withRecord(DRAFT)(client);
        client.setQueryData(goodsReceiptQuery(GRN_ID).queryKey, RECEIPT);
      },
    );
    expect(draft).toContain('Edit draft purchase bill');
    expect(draft).toContain('value="ST/4471"');
    expect(draft).toContain('value="90.00"');
    expect(draft).toContain('GRN-1226-0003');
    expect(draft).toContain('Received');
    // The GRN-linked line's item is fixed: shown as text, no item picker for it.
    expect(draft).toContain('ITEM-0001 — Steel rod');
    expect(draft).not.toContain('Choose an item');
  });
});

describe('purchase bill form values', () => {
  it('starts empty with one priced line', () => {
    expect(emptyPurchaseBillValues('2026-12-09')).toEqual({
      supplierId: '',
      purchaseOrderId: '',
      goodsReceiptIds: [],
      supplierBillNo: '',
      supplierBillDate: '',
      documentDate: '2026-12-09',
      dueDate: '',
      paymentTermId: '',
      notes: '',
      lines: [emptyPurchaseBillLine()],
    });
  });

  it('round-trips a draft; empty references go as null and an empty due date as ""', () => {
    const values = toPurchaseBillFormValues(DRAFT);
    expect(toPurchaseBillInput(values)).toEqual({
      supplierId: SUPPLIER.id,
      purchaseOrderId: PO_ID,
      goodsReceiptIds: [GRN_ID],
      supplierBillNo: 'ST/4471',
      supplierBillDate: '2026-12-08',
      documentDate: '2026-12-09',
      dueDate: '2027-01-07',
      paymentTermId: TERM.id,
      notes: 'Checked against GRN',
      lines: [
        {
          itemId: ROD.id,
          qty: '4.000',
          uomId: null,
          rate: '90.00',
          discountPct: '5.00',
          gstRate: '18',
          goodsReceiptLineId: GRN_ROD_LINE,
        },
      ],
    });
    expect(
      toPurchaseBillInput({ ...values, purchaseOrderId: '', paymentTermId: '', dueDate: '' }),
    ).toMatchObject({ purchaseOrderId: null, paymentTermId: null, dueDate: '' });
  });

  it('names one error target per chosen GRN', () => {
    expect(purchaseBillErrorHeader(2)).toEqual(
      expect.arrayContaining(['goodsReceiptIds', 'goodsReceiptIds[0]', 'goodsReceiptIds[1]']),
    );
  });
});

describe('GRN lines on a bill', () => {
  const priced = new Map([
    [GRN_ROD_LINE, { rate: '90.00', uomFactor: '1.000', discountPct: '5.00', gstRate: '18' }],
  ]);

  it('makes one linked line per GRN line with its received qty; unpriced lines stay empty', () => {
    expect(linesFromReceipt(RECEIPT, priced)).toEqual([
      {
        itemId: ROD.id,
        qty: '4.000',
        uomId: null,
        rate: '90.00',
        rateBasis: { rate: '90.00', uomFactor: '1.000' },
        discountPct: '5.00',
        gstRate: '18',
        goodsReceiptLineId: GRN_ROD_LINE,
      },
      {
        itemId: BOLT.id,
        qty: '10.000',
        uomId: null,
        rate: '',
        rateBasis: null,
        discountPct: '0',
        gstRate: '',
        goodsReceiptLineId: GRN_BOLT_LINE,
      },
    ]);
  });

  it('adding drops blank lines and skips GRN lines already on the bill', () => {
    const added = linesFromReceipt(RECEIPT, priced);
    const typed = { ...emptyPurchaseBillLine(), itemId: BOLT.id, qty: '1' };
    const once = addReceiptLines([emptyPurchaseBillLine(), typed], added);
    expect(once).toEqual([typed, ...added]);
    expect(addReceiptLines(once, added)).toEqual(once);
  });

  it('removing drops that GRN’s lines and keeps one blank line when none is left', () => {
    const added = linesFromReceipt(RECEIPT, priced);
    const ids = new Set([GRN_ROD_LINE, GRN_BOLT_LINE]);
    expect(removeReceiptLines(added, ids)).toEqual([emptyPurchaseBillLine()]);
    const typed = { ...emptyPurchaseBillLine(), itemId: BOLT.id };
    expect(removeReceiptLines([...added, typed], ids)).toEqual([typed]);
    expect(unlinkBillLines(added).every((line) => line.goodsReceiptLineId === null)).toBe(true);
  });

  it('reads prices from the PO line, else the item master, else leaves them empty', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { staleTime: Infinity, retry: false } },
    });
    client.setQueryData(goodsReceiptQuery(GRN_ID).queryKey, RECEIPT);
    client.setQueryData(purchaseOrderQuery(PO_ID).queryKey, ORDER);
    client.setQueryData(itemApi.keys.detail(BOLT.id), BOLT_ITEM);

    const all = await fetchReceiptLines(client, GRN_ID, {
      canReadOrders: true,
      canReadItems: true,
    });
    expect(all.lines.map((line) => [line.rate, line.discountPct, line.gstRate])).toEqual([
      ['90.00', '5.00', '18'],
      ['2.50', '0', '12'],
    ]);

    const itemsOnly = await fetchReceiptLines(client, GRN_ID, {
      canReadOrders: false,
      canReadItems: true,
    });
    // Without the PO the rod is priced from the item master too; its record is not cached here,
    // so the failed read leaves the line for the user.
    expect(itemsOnly.lines.map((line) => line.rate)).toEqual(['', '2.50']);

    const none = await fetchReceiptLines(client, GRN_ID, {
      canReadOrders: false,
      canReadItems: false,
    });
    expect(none.lines.map((line) => line.rate)).toEqual(['', '']);
  });
});

describe('toBillOrderOptions', () => {
  const page = (items: Omit<PurchaseOrder, 'lines' | 'editable'>[], total = items.length) => ({
    items,
    total,
    page: 1,
    pageSize: 50,
  });
  // A list row: the options read only header fields (the extra `lines` is ignored).
  const row: Omit<PurchaseOrder, 'lines' | 'editable'> = { ...ORDER };
  const RECEIVED = {
    ...row,
    id: '0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d',
    number: 'POR-1126-0001',
    documentDate: '2026-11-02',
    status: 'RECEIVED' as const,
  };

  it('merges the sent statuses newest first and keeps the PO saved on the bill', () => {
    const result = toBillOrderOptions([page([]), page([row]), page([RECEIVED])], undefined, null);
    expect(result.items.map((option) => option.code)).toEqual(['POR-1226-0007', 'POR-1126-0001']);
    expect(result.truncated).toBe(false);

    const known = { id: 'f0e1d2c3-b4a5-4968-8776-655443322110', number: 'POR-1026-0009' };
    const kept = toBillOrderOptions([page([row])], known.id, known);
    expect(kept.items.at(-1)).toEqual({
      id: known.id,
      code: known.number,
      name: 'Saved on this bill',
      isActive: true,
    });
    expect(toBillOrderOptions([page([row], 80)], undefined, null).truncated).toBe(true);
  });
});
