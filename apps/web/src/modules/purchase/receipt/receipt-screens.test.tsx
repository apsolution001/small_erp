/**
 * Goods receipt screens without a browser (pages rendered to HTML, cache pre-filled), the form
 * value mapping and the open-PO dropdown.
 */
import type { GoodsReceipt, PurchaseOrder } from '@erp/shared';
import type { QueryClient } from '@tanstack/react-query';
import type { RouteObject } from 'react-router';
import { describe, expect, it } from 'vitest';
import { defaultListState } from '@/components/data-table/list-state';
import { todayIso } from '@/components/document/document-format';
import { toDocumentListQuery } from '@/components/document/document-list';
import { renderPage, testSession } from '@/components/document/document-screen-test-utils';
import { inMainUnit, mainUnitOf } from '@/components/document/line-unit-test-data';
import { optionsQuery } from '@/core/options/options';
import { warehouseApi } from '@/modules/masters/warehouse/warehouse.api';
import { purchaseOrderPendingQuery } from '../order/order.api';
import { GoodsReceiptCreatePage, GoodsReceiptEditPage } from './GoodsReceiptFormPage';
import { GoodsReceiptListPage } from './GoodsReceiptListPage';
import { GoodsReceiptViewPage } from './GoodsReceiptViewPage';
import { toOpenOrderOptions } from './open-order-options';
import { goodsReceiptApi } from './receipt.api';
import {
  emptyGoodsReceiptValues,
  linesFromPending,
  toGoodsReceiptFormValues,
  toGoodsReceiptInput,
  unlinkLines,
  type PurchaseOrderPending,
} from './receipt-form';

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
const PO_ID = '9e8d7c6b-5a49-4382-9716-05f4e3d2c1b0';
const PO_LINE_ID = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';

const POSTED: GoodsReceipt = {
  id: '4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a',
  number: 'GRN-1226-0003',
  documentDate: '2026-12-09',
  notes: null,
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
  postedAt: '2026-12-09T11:00:00.000Z',
  cancelledAt: null,
  status: 'POSTED',
  supplier: SUPPLIER,
  purchaseOrder: { id: PO_ID, number: 'POR-1226-0007' },
  warehouse: WAREHOUSE,
  supplierDocNo: 'CH-552',
  lines: [
    {
      id: '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d',
      lineNo: 1,
      ...inMainUnit(ROD, '4.000'),
      bin: null,
      returnedQty: '1.000',
      purchaseOrderLineId: PO_LINE_ID,
    },
  ],
};
const DRAFT: GoodsReceipt = {
  ...POSTED,
  id: '8b9c0d1e-2f3a-4b4c-9d5e-6f7a8b9c0d1e',
  number: null,
  status: 'DRAFT',
  postedAt: null,
};

const PO_ROW: Omit<PurchaseOrder, 'lines' | 'editable'> = {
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
};
const PENDING: PurchaseOrderPending = {
  purchaseOrder: PO_ROW,
  lines: [
    {
      purchaseOrderLineId: PO_LINE_ID,
      item: ROD,
      pendingQty: '6.000',
      ...mainUnitOf(ROD),
      rate: '90.00',
      discountPct: '0.00',
      gstRate: 18,
    },
  ],
};

const withRecord = (receipt: GoodsReceipt) => (client: QueryClient) => {
  client.setQueryData(goodsReceiptApi.keys.detail(receipt.id), receipt);
};

const WAREHOUSE_OPTION = { ...WAREHOUSE, isActive: true };
const withOneWarehouse = (client: QueryClient) => {
  client.setQueryData([...warehouseApi.options.key, optionsQuery('', null)], {
    items: [WAREHOUSE_OPTION],
    truncated: false,
  });
  client.setQueryData([...warehouseApi.options.key, optionsQuery('', WAREHOUSE.id)], {
    items: [WAREHOUSE_OPTION],
    truncated: false,
  });
};

const GRN_PERMISSIONS = [
  'purchase.receipt.view',
  'purchase.receipt.edit',
  'purchase.receipt.post',
  'purchase.receipt.cancel',
] as const;

describe('Goods receipt list page', () => {
  const routes: RouteObject[] = [{ path: '/purchase/receipts', element: <GoodsReceiptListPage /> }];

  it('shows number, date, supplier, PO no., warehouse and status', () => {
    const html = renderPage('/purchase/receipts', testSession([], true), routes, (client) => {
      client.setQueryData(goodsReceiptApi.keys.list(toDocumentListQuery(defaultListState())), {
        items: [POSTED, { ...DRAFT, purchaseOrder: null }],
        total: 2,
        page: 1,
        pageSize: 50,
      });
    });
    expect(html).toContain('GRN-1226-0003');
    expect(html).toContain('Draft');
    expect(html).toContain('09 Dec 2026');
    expect(html).toContain('Steel Traders');
    expect(html).toContain('POR-1226-0007');
    expect(html).toContain('Main store');
    expect(html).toContain('Posted');
    expect(html).toContain('New goods receipt');
    expect(html).toContain('aria-label="Status"');
    expect(html).not.toContain('Show receipts of every PO');
  });

  it('lists the receipts of one PO from the URL and offers to show all', () => {
    const html = renderPage(
      `/purchase/receipts?purchaseOrderId=${PO_ID}`,
      testSession([], true),
      routes,
      (client) => {
        client.setQueryData(
          goodsReceiptApi.keys.list(
            toDocumentListQuery(defaultListState(), { purchaseOrderId: PO_ID }),
          ),
          { items: [POSTED], total: 1, page: 1, pageSize: 50 },
        );
      },
    );
    expect(html).toContain('GRN-1226-0003');
    expect(html).toContain('Show receipts of every PO');
  });
});

describe('Goods receipt view page', () => {
  const routes: RouteObject[] = [
    { path: '/purchase/receipts/:id', element: <GoodsReceiptViewPage /> },
  ];

  it('shows a posted GRN with Cancel, Return goods and a link to its PO', () => {
    const html = renderPage(
      `/purchase/receipts/${POSTED.id}`,
      testSession([...GRN_PERMISSIONS, 'purchase.return.create', 'purchase.order.view']),
      routes,
      withRecord(POSTED),
    );
    expect(html).toContain('GRN-1226-0003');
    expect(html).toContain('MAIN — Main store');
    expect(html).toContain('CH-552');
    expect(html).toContain(`href="/purchase/orders/${PO_ID}"`);
    expect(html).toContain('4.000 KG');
    expect(html).toContain('1.000 KG');
    expect(html).toContain('Cancel document');
    expect(html).toContain(`href="/purchase/returns/new?goodsReceiptId=${POSTED.id}"`);
    expect(html).not.toContain(`/purchase/receipts/${POSTED.id}/edit`);
  });

  it('shows the PO number as text without purchase.order.view, and no return without its right', () => {
    const html = renderPage(
      `/purchase/receipts/${POSTED.id}`,
      testSession([...GRN_PERMISSIONS]),
      routes,
      withRecord(POSTED),
    );
    expect(html).toContain('POR-1226-0007');
    expect(html).not.toContain(`href="/purchase/orders/${PO_ID}"`);
    expect(html).not.toContain('Return goods');
  });

  it('offers Edit, Delete and Post on a draft, and no Return goods', () => {
    const html = renderPage(
      `/purchase/receipts/${DRAFT.id}`,
      testSession([...GRN_PERMISSIONS, 'purchase.return.create']),
      routes,
      withRecord(DRAFT),
    );
    expect(html).toContain('Draft goods receipt');
    expect(html).toContain(`href="/purchase/receipts/${DRAFT.id}/edit"`);
    expect(html).toContain('Delete');
    expect(html).toContain('Post');
    expect(html).not.toContain('Return goods');
    expect(html).not.toContain('Cancel document');
  });
});

describe('Goods receipt form page', () => {
  const createRoutes: RouteObject[] = [
    { path: '/purchase/receipts/new', element: <GoodsReceiptCreatePage /> },
  ];

  it('waits for the warehouse list before opening', () => {
    const html = renderPage('/purchase/receipts/new', testSession([], true), createRoutes);
    expect(html).toContain('data-slot="skeleton"');
    expect(html).not.toContain('id="warehouseId"');
  });

  it('opens dated today with the only active warehouse chosen and qty-only lines', () => {
    const html = renderPage(
      '/purchase/receipts/new',
      testSession([], true),
      createRoutes,
      withOneWarehouse,
    );
    expect(html).toContain('New goods receipt');
    for (const id of [
      'supplierId',
      'purchaseOrderId',
      'documentDate',
      'warehouseId',
      'supplierDocNo',
      'notes',
      'lines[0].itemId',
      'lines[0].qty',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).not.toContain('id="lines[0].rate"');
    expect(html).toContain(`value="${todayIso()}"`);
    expect(html).toContain('MAIN — Main store');
    expect(html).not.toContain('Pending on PO');
  });

  it('opened from a PO, fills the PO lines with their pending quantity', () => {
    const html = renderPage(
      `/purchase/receipts/new?purchaseOrderId=${PO_ID}`,
      testSession([], true),
      createRoutes,
      (client) => {
        withOneWarehouse(client);
        client.setQueryData(purchaseOrderPendingQuery(PO_ID).queryKey, PENDING);
      },
    );
    expect(html).toContain('value="6.000"');
    expect(html).toContain('ITEM-0001 — Steel rod');
    expect(html).toContain('Pending on PO');
    expect(html).toContain('6.000 KG');
    // The PO line's item is fixed: shown as text, no item picker for that line.
    expect(html).not.toContain('Choose an item');
  });

  it('refuses to edit a posted GRN and opens a draft with its values', () => {
    const editRoutes: RouteObject[] = [
      { path: '/purchase/receipts/:id/edit', element: <GoodsReceiptEditPage /> },
    ];
    const posted = renderPage(
      `/purchase/receipts/${POSTED.id}/edit`,
      testSession([], true),
      editRoutes,
      withRecord(POSTED),
    );
    expect(posted).toContain('can&#x27;t be edited');

    const draft = renderPage(
      `/purchase/receipts/${DRAFT.id}/edit`,
      testSession([], true),
      editRoutes,
      withRecord(DRAFT),
    );
    expect(draft).toContain('Edit draft goods receipt');
    expect(draft).toContain('value="CH-552"');
    expect(draft).toContain('value="4.000"');
  });
});

describe('goods receipt form values', () => {
  it('starts empty, or from a PO with its supplier and pending lines', () => {
    expect(emptyGoodsReceiptValues('2026-12-09', null, null)).toEqual({
      supplierId: '',
      purchaseOrderId: '',
      documentDate: '2026-12-09',
      warehouseId: '',
      supplierDocNo: '',
      notes: '',
      lines: [{ itemId: '', binId: '', qty: '', uomId: null, purchaseOrderLineId: null }],
    });
    expect(emptyGoodsReceiptValues('2026-12-09', WAREHOUSE.id, PENDING)).toMatchObject({
      supplierId: SUPPLIER.id,
      purchaseOrderId: PO_ID,
      warehouseId: WAREHOUSE.id,
      lines: [{ itemId: ROD.id, qty: '6.000', purchaseOrderLineId: PO_LINE_ID }],
    });
    expect(linesFromPending({ ...PENDING, lines: [] })).toEqual([]);
  });

  it('round-trips a draft; an empty PO is sent as null', () => {
    const values = toGoodsReceiptFormValues(DRAFT);
    expect(toGoodsReceiptInput(values)).toEqual({
      supplierId: SUPPLIER.id,
      purchaseOrderId: PO_ID,
      documentDate: '2026-12-09',
      warehouseId: WAREHOUSE.id,
      supplierDocNo: 'CH-552',
      notes: '',
      lines: [
        { itemId: ROD.id, binId: null, qty: '4.000', uomId: null, purchaseOrderLineId: PO_LINE_ID },
      ],
    });
    expect(
      toGoodsReceiptInput({ ...values, purchaseOrderId: '', lines: unlinkLines(values.lines) }),
    ).toMatchObject({
      purchaseOrderId: null,
      lines: [{ purchaseOrderLineId: null }],
    });
  });
});

describe('toOpenOrderOptions', () => {
  const page = (items: Omit<PurchaseOrder, 'lines' | 'editable'>[], total = items.length) => ({
    items,
    total,
    page: 1,
    pageSize: 50,
  });
  const OLDER = {
    ...PO_ROW,
    id: '0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d',
    number: 'POR-1126-0001',
    documentDate: '2026-11-02',
    status: 'SENT' as const,
  };

  it('merges SENT and PARTLY_RECEIVED, newest first, labelled by number', () => {
    const result = toOpenOrderOptions([page([OLDER]), page([PO_ROW])], undefined, null);
    expect(result.items.map((option) => option.code)).toEqual(['POR-1226-0007', 'POR-1126-0001']);
    expect(result.items[0]).toEqual({
      id: PO_ID,
      code: 'POR-1226-0007',
      name: 'Steel Traders, 05 Dec 2026',
      isActive: true,
    });
    expect(result.truncated).toBe(false);
  });

  it('keeps the PO saved on the receipt even when it is no longer open', () => {
    const known = { id: OLDER.id, number: 'POR-1126-0001' };
    const result = toOpenOrderOptions([page([]), page([PO_ROW])], OLDER.id, known);
    expect(result.items.map((option) => option.id)).toEqual([PO_ID, OLDER.id]);
  });

  it('says when more POs match than were sent', () => {
    expect(toOpenOrderOptions([page([PO_ROW], 80), page([])], undefined, null).truncated).toBe(
      true,
    );
  });
});
