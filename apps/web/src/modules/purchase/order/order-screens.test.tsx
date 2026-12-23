/**
 * Purchase order screens without a browser (pages rendered to HTML, cache pre-filled), plus the
 * form value mapping.
 */
import type { PurchaseOrder } from '@erp/shared';
import type { QueryClient } from '@tanstack/react-query';
import type { RouteObject } from 'react-router';
import { describe, expect, it } from 'vitest';
import { defaultListState } from '@/components/data-table/list-state';
import { todayIso } from '@/components/document/document-format';
import { emptyPricedLine } from '@/components/document/document-lines';
import { toDocumentListQuery } from '@/components/document/document-list';
import { renderPage, testSession } from '@/components/document/document-screen-test-utils';
import { inMainUnit } from '@/components/document/line-unit-test-data';
import {
  emptyPurchaseOrderValues,
  toPurchaseOrderFormValues,
  toPurchaseOrderInput,
} from './order-form';
import { purchaseOrderApi } from './order.api';
import { PurchaseOrderCreatePage, PurchaseOrderEditPage } from './PurchaseOrderFormPage';
import { PurchaseOrderListPage } from './PurchaseOrderListPage';
import { PurchaseOrderViewPage } from './PurchaseOrderViewPage';

const SUPPLIER = {
  id: '5b6c7d8e-9f0a-4b1c-8d2e-3f4a5b6c7d8e',
  code: 'SUP-0001',
  name: 'Steel Traders',
  stateCode: '27',
};
const ROD = {
  id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f',
  code: 'ITEM-0001',
  name: 'Steel rod',
  uomCode: 'KG',
  uomDecimals: 3,
};

const SENT: PurchaseOrder = {
  editable: false,
  id: '9e8d7c6b-5a49-4382-9716-05f4e3d2c1b0',
  number: 'POR-1226-0007',
  documentDate: '2026-12-09',
  notes: 'Deliver to gate 2',
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
  postedAt: '2026-12-09T11:00:00.000Z',
  cancelledAt: null,
  status: 'PARTLY_RECEIVED',
  supplier: SUPPLIER,
  expectedDate: '2026-12-20',
  paymentTerm: { id: '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b', name: 'Net 30' },
  taxMode: 'INTRA',
  taxableTotal: '900.00',
  cgstTotal: '81.00',
  sgstTotal: '81.00',
  igstTotal: '0.00',
  grandTotal: '1062.00',
  lines: [
    {
      id: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
      lineNo: 1,
      ...inMainUnit(ROD, '10.000'),
      receivedQty: '4.000',
      pendingQty: '6.000',
      rate: '100.00',
      discountPct: '10.00',
      gstRate: 18,
      taxableAmount: '900.00',
      cgstAmount: '81.00',
      sgstAmount: '81.00',
      igstAmount: '0.00',
      lineTotal: '1062.00',
    },
  ],
};
const DRAFT: PurchaseOrder = {
  ...SENT,
  id: '4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a',
  number: null,
  editable: true,
  status: 'DRAFT',
  postedAt: null,
};

const PO_PERMISSIONS = [
  'purchase.order.view',
  'purchase.order.edit',
  'purchase.order.post',
  'purchase.order.cancel',
] as const;

const withList = (client: QueryClient) => {
  // List rows carry no lines; the extra field is ignored by the table.
  client.setQueryData(purchaseOrderApi.keys.list(toDocumentListQuery(defaultListState())), {
    items: [SENT, DRAFT],
    total: 2,
    page: 1,
    pageSize: 50,
  });
};

const withRecord = (order: PurchaseOrder) => (client: QueryClient) => {
  client.setQueryData(purchaseOrderApi.keys.detail(order.id), order);
};

describe('Purchase order list page', () => {
  const routes: RouteObject[] = [{ path: '/purchase/orders', element: <PurchaseOrderListPage /> }];

  it('shows number (or Draft), date, supplier, status and grand total', () => {
    const html = renderPage('/purchase/orders', testSession([], true), routes, withList);
    expect(html).toContain('POR-1226-0007');
    expect(html).toContain('Draft');
    expect(html).toContain('09 Dec 2026');
    expect(html).toContain('Steel Traders');
    expect(html).toContain('Partly received');
    expect(html).toContain('1,062.00');
    expect(html).toContain('New purchase order');
    expect(html).toContain('Export Excel');
  });

  it('offers status, supplier and date filters, not the active filter', () => {
    const html = renderPage('/purchase/orders', testSession([], true), routes, withList);
    expect(html).toContain('aria-label="Status"');
    expect(html).toContain('All suppliers');
    expect(html).toContain('aria-label="From date"');
    expect(html).toContain('aria-label="To date"');
    expect(html).not.toContain('Inactive');
  });

  it('asks the API for the status, supplier and dates in the URL', () => {
    const url = `/purchase/orders?status=SENT&supplierId=${SUPPLIER.id}&dateFrom=2026-12-01`;
    const html = renderPage(url, testSession([], true), routes, (client) => {
      const state = { ...defaultListState(), filters: { status: 'SENT' } };
      const query = toDocumentListQuery(state, { supplierId: SUPPLIER.id, dateFrom: '2026-12-01' });
      client.setQueryData(purchaseOrderApi.keys.list(query), {
        items: [{ ...SENT, status: 'SENT', lines: undefined }],
        total: 1,
        page: 1,
        pageSize: 50,
      });
    });
    expect(html).toContain('POR-1226-0007');
    expect(html).toContain('1 record');
  });

  it('hides New and Export without their permissions', () => {
    const html = renderPage(
      '/purchase/orders',
      testSession(['purchase.order.view']),
      routes,
      withList,
    );
    expect(html).toContain('POR-1226-0007');
    expect(html).not.toContain('New purchase order');
    expect(html).not.toContain('Export Excel');
  });
});

describe('Purchase order view page', () => {
  const routes: RouteObject[] = [
    { path: '/purchase/orders/:id', element: <PurchaseOrderViewPage /> },
  ];

  it('shows lines with received and pending, server totals split CGST / SGST, Cancel', () => {
    const html = renderPage(
      `/purchase/orders/${SENT.id}`,
      testSession([...PO_PERMISSIONS, 'purchase.receipt.create', 'purchase.receipt.view']),
      routes,
      withRecord(SENT),
    );
    expect(html).toContain('POR-1226-0007');
    expect(html).toContain('SUP-0001 — Steel Traders');
    expect(html).toContain('Net 30');
    expect(html).toContain('20 Dec 2026');
    expect(html).toContain('ITEM-0001 — Steel rod');
    // Shown with the unit's decimals (KG: 3).
    expect(html).toContain('10.000 KG');
    expect(html).toContain('4.000 KG');
    expect(html).toContain('6.000 KG');
    expect(html).toContain('CGST');
    expect(html).toContain('SGST');
    expect(html).not.toContain('IGST');
    expect(html).toContain('1,062.00');
    expect(html).toContain('Cancel document');
    expect(html).not.toContain('>Post<');
    expect(html).not.toContain(`/purchase/orders/${SENT.id}/edit`);
    expect(html).toContain(`href="/purchase/receipts/new?purchaseOrderId=${SENT.id}"`);
    expect(html).toContain(`href="/purchase/receipts?purchaseOrderId=${SENT.id}"`);
  });

  it('shows the subtotal and the total discount above the grand total', () => {
    const html = renderPage(
      `/purchase/orders/${SENT.id}`,
      testSession([...PO_PERMISSIONS]),
      routes,
      withRecord(SENT),
    );
    // 10 × 100.00 = 1,000.00 at 10%
    expect(html).toContain('1,000.00');
    expect(html).toContain('-100.00');
    expect(html.indexOf('Subtotal')).toBeGreaterThan(-1);
    expect(html.indexOf('Subtotal')).toBeLessThan(html.indexOf('Grand total'));
  });

  it('offers Receive goods only with purchase.receipt.create', () => {
    const html = renderPage(
      `/purchase/orders/${SENT.id}`,
      testSession([...PO_PERMISSIONS]),
      routes,
      withRecord(SENT),
    );
    expect(html).not.toContain('Receive goods');
  });

  it('offers Edit, Delete and Post on a draft, and no number yet', () => {
    const html = renderPage(
      `/purchase/orders/${DRAFT.id}`,
      testSession([...PO_PERMISSIONS, 'purchase.receipt.create']),
      routes,
      withRecord(DRAFT),
    );
    expect(html).toContain('Draft purchase order');
    expect(html).toContain('Given when posted');
    expect(html).toContain(`href="/purchase/orders/${DRAFT.id}/edit"`);
    expect(html).toContain('Delete');
    expect(html).toContain('Post');
    expect(html).not.toContain('Cancel document');
    expect(html).not.toContain('Receive goods');
  });

  it('offers Print / Download PDF only with purchase.order.print, on a draft too', () => {
    for (const record of [SENT, DRAFT]) {
      const allowed = renderPage(
        `/purchase/orders/${record.id}`,
        testSession(['purchase.order.view', 'purchase.order.print']),
        routes,
        withRecord(record),
      );
      expect(allowed).toContain('Print / Download PDF');
    }
    const denied = renderPage(
      `/purchase/orders/${SENT.id}`,
      testSession([...PO_PERMISSIONS]),
      routes,
      withRecord(SENT),
    );
    expect(denied).not.toContain('Print / Download PDF');
  });

  it('shows no actions to a view-only user', () => {
    const html = renderPage(
      `/purchase/orders/${DRAFT.id}`,
      testSession(['purchase.order.view']),
      routes,
      withRecord(DRAFT),
    );
    expect(html).not.toContain('/edit');
    expect(html).not.toContain('Delete');
    expect(html).not.toContain('Posting');
  });

  it('shows "not found" for a malformed id', () => {
    const html = renderPage('/purchase/orders/nope', testSession([], true), routes);
    expect(html).toContain('Not found');
  });
});

describe('Purchase order form page', () => {
  it('opens a new draft dated today with one priced line and a preview', () => {
    const routes: RouteObject[] = [
      { path: '/purchase/orders/new', element: <PurchaseOrderCreatePage /> },
    ];
    const html = renderPage('/purchase/orders/new', testSession([], true), routes);
    expect(html).toContain('New purchase order');
    for (const id of [
      'supplierId',
      'documentDate',
      'expectedDate',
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
    expect(html).toContain('Add line');
    expect(html).toContain('Grand total (preview)');
    expect(html).toContain('1 line is not counted until filled in');
    expect(html).toContain('Save draft');
  });

  it('opens a draft with its lines and previews their amounts', () => {
    const routes: RouteObject[] = [
      { path: '/purchase/orders/:id/edit', element: <PurchaseOrderEditPage /> },
    ];
    const html = renderPage(
      `/purchase/orders/${DRAFT.id}/edit`,
      testSession([], true),
      routes,
      withRecord(DRAFT),
    );
    expect(html).toContain('Edit draft purchase order');
    expect(html).toContain('value="10.000"');
    expect(html).toContain('value="100.00"');
    expect(html).toContain('KG');
    expect(html).toContain('1,062.00');
    // The company's state is not loaded here: one GST figure, not a split.
    expect(html).toContain('>GST<');
  });

  it('refuses to edit a posted PO', () => {
    const routes: RouteObject[] = [
      { path: '/purchase/orders/:id/edit', element: <PurchaseOrderEditPage /> },
    ];
    const html = renderPage(
      `/purchase/orders/${SENT.id}/edit`,
      testSession([], true),
      routes,
      withRecord(SENT),
    );
    expect(html).toContain('can&#x27;t be edited');
    expect(html).not.toContain('id="lines[0].qty"');
  });
});

describe('purchase order form values', () => {
  it('starts a new PO dated today with one empty priced line', () => {
    expect(emptyPurchaseOrderValues('2026-12-09', emptyPricedLine)).toEqual({
      supplierId: '',
      documentDate: '2026-12-09',
      expectedDate: '',
      paymentTermId: '',
      notes: '',
      lines: [
        {
          itemId: '',
          qty: '',
          uomId: null,
          rate: '',
          rateBasis: null,
          discountPct: '0',
          gstRate: '',
        },
      ],
    });
  });

  it('round-trips a draft: empty term → null, GST rate as text', () => {
    const values = toPurchaseOrderFormValues(DRAFT);
    expect(values.lines[0]).toEqual({
      itemId: ROD.id,
      qty: '10.000',
      uomId: null,
      rate: '100.00',
      rateBasis: { rate: '100.00', uomFactor: '1.000' },
      discountPct: '10.00',
      gstRate: '18',
    });
    expect(toPurchaseOrderInput(values).paymentTermId).toBe(SENT.paymentTerm?.id);
    expect(toPurchaseOrderInput({ ...values, paymentTermId: '' })).toMatchObject({
      supplierId: SUPPLIER.id,
      expectedDate: '2026-12-20',
      paymentTermId: null,
      notes: 'Deliver to gate 2',
    });
  });
});
