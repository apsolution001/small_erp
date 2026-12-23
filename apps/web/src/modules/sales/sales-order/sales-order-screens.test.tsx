/**
 * Sales order screens without a browser (pages rendered to HTML, cache pre-filled), plus the form
 * value mapping, quotation → order lines and the sent-quotation dropdown options.
 */
import type { Quotation, SalesOrder } from '@erp/shared';
import type { QueryClient } from '@tanstack/react-query';
import type { RouteObject } from 'react-router';
import { describe, expect, it } from 'vitest';
import { defaultListState } from '@/components/data-table/list-state';
import { todayIso } from '@/components/document/document-format';
import { toDocumentListQuery } from '@/components/document/document-list';
import { renderPage, testSession } from '@/components/document/document-screen-test-utils';
import { quotationApi } from '@/modules/sales/quotation/quotation.api';
import { toSentQuotationOptions } from './order-quotation';
import {
  emptySalesOrderValues,
  linesFromQuotation,
  toSalesOrderFormValues,
  toSalesOrderInput,
  unlinkLines,
} from './sales-order-form';
import { createChallanFromOrderPath, salesOrderApi, salesOrderPaths } from './sales-order.api';
import { SalesOrderCreatePage, SalesOrderEditPage } from './SalesOrderFormPage';
import { SalesOrderListPage } from './SalesOrderListPage';
import { SalesOrderViewPage } from './SalesOrderViewPage';

const CUSTOMER = {
  id: '5b6c7d8e-9f0a-4b1c-8d2e-3f4a5b6c7d8e',
  code: 'CUST-0001',
  name: 'Pune Engineering',
  stateCode: '27',
};
const ROD = {
  id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f',
  code: 'ITEM-0001',
  name: 'Steel rod',
  uomCode: 'KG',
  uomDecimals: 3,
};
const TERM = { id: '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b', name: 'Net 30' };

const AMOUNTS = {
  rate: '150.00',
  discountPct: '5.00',
  gstRate: 18,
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

const QUOTATION: Quotation = {
  id: '9e8d7c6b-5a49-4382-9716-05f4e3d2c1b0',
  number: 'QUO-1226-0007',
  documentDate: '2026-12-09',
  notes: null,
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
  postedAt: '2026-12-09T11:00:00.000Z',
  cancelledAt: null,
  status: 'SENT',
  customer: CUSTOMER,
  validUntil: '2026-12-31',
  paymentTerm: TERM,
  lead: null,
  salesOrder: null,
  editable: false,
  ...TOTALS,
  lines: [
    {
      id: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
      lineNo: 1,
      item: ROD,
      qty: '10.000',
      ...AMOUNTS,
    },
  ],
};

const PARTLY: SalesOrder = {
  id: '6f7a8b9c-0d1e-4f2a-8b3c-4d5e6f7a8b9c',
  number: 'SOR-1226-0003',
  documentDate: '2026-12-10',
  notes: 'Deliver to gate 2',
  createdAt: '2026-12-10T10:00:00.000Z',
  updatedAt: '2026-12-10T10:00:00.000Z',
  postedAt: '2026-12-10T11:00:00.000Z',
  cancelledAt: null,
  status: 'PARTLY_DELIVERED',
  customer: CUSTOMER,
  quotation: { id: QUOTATION.id, number: 'QUO-1226-0007' },
  customerPoNo: 'PE/PO/4411',
  customerPoDate: '2026-12-08',
  expectedDeliveryDate: '2026-12-20',
  paymentTerm: TERM,
  editable: false,
  ...TOTALS,
  lines: [
    {
      id: '2d3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a',
      lineNo: 1,
      item: ROD,
      qty: '10.000',
      deliveredQty: '6.000',
      pendingQty: '4.000',
      quotationLineId: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
      ...AMOUNTS,
    },
  ],
};
const DRAFT: SalesOrder = {
  ...PARTLY,
  id: '4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a',
  number: null,
  status: 'DRAFT',
  editable: true,
  postedAt: null,
  lines: PARTLY.lines.map((line) => ({ ...line, deliveredQty: '0.000', pendingQty: '10.000' })),
};
const DELIVERED: SalesOrder = {
  ...PARTLY,
  id: '8b9c0d1e-2f3a-4b4c-8d5e-6f7a8b9c0d1e',
  status: 'DELIVERED',
};

const ORDER_PERMISSIONS = [
  'sales.order.view',
  'sales.order.edit',
  'sales.order.post',
  'sales.order.cancel',
  'sales.quotation.view',
  'sales.deliveryChallan.create',
] as const;

const withList = (client: QueryClient) => {
  client.setQueryData(salesOrderApi.keys.list(toDocumentListQuery(defaultListState())), {
    items: [PARTLY, DRAFT],
    total: 2,
    page: 1,
    pageSize: 50,
  });
};

const withRecord = (order: SalesOrder) => (client: QueryClient) => {
  client.setQueryData(salesOrderApi.keys.detail(order.id), order);
};

describe('Sales order list page', () => {
  const routes: RouteObject[] = [{ path: '/sales/orders', element: <SalesOrderListPage /> }];

  it('shows number (or Draft), date, customer, PO no., delivery date, status and total', () => {
    const html = renderPage('/sales/orders', testSession([], true), routes, withList);
    expect(html).toContain('SOR-1226-0003');
    expect(html).toContain('Draft');
    expect(html).toContain('10 Dec 2026');
    expect(html).toContain('20 Dec 2026');
    expect(html).toContain('Pune Engineering');
    expect(html).toContain('PE/PO/4411');
    expect(html).toContain('Partly delivered');
    expect(html).toContain('1,681.50');
    expect(html).toContain('New sales order');
    expect(html).toContain('Export Excel');
  });

  it('asks the API for the quotation, status and customer in the URL', () => {
    const url = `/sales/orders?status=CONFIRMED&quotationId=${QUOTATION.id}`;
    const html = renderPage(url, testSession([], true), routes, (client) => {
      const state = { ...defaultListState(), filters: { status: 'CONFIRMED' } };
      const query = toDocumentListQuery(state, { quotationId: QUOTATION.id });
      client.setQueryData(salesOrderApi.keys.list(query), {
        items: [{ ...PARTLY, status: 'CONFIRMED', lines: undefined }],
        total: 1,
        page: 1,
        pageSize: 50,
      });
    });
    expect(html).toContain('SOR-1226-0003');
    expect(html).toContain('1 record');
  });

  it('hides New and Export without their permissions', () => {
    const html = renderPage('/sales/orders', testSession(['sales.order.view']), routes, withList);
    expect(html).toContain('SOR-1226-0003');
    expect(html).not.toContain('New sales order');
    expect(html).not.toContain('Export Excel');
  });
});

describe('Sales order view page', () => {
  const routes: RouteObject[] = [{ path: '/sales/orders/:id', element: <SalesOrderViewPage /> }];

  it('shows header, quotation link, ordered / delivered / pending, totals, challan link, Cancel', () => {
    const html = renderPage(
      `/sales/orders/${PARTLY.id}`,
      testSession([...ORDER_PERMISSIONS]),
      routes,
      withRecord(PARTLY),
    );
    expect(html).toContain('SOR-1226-0003');
    expect(html).toContain('Partly delivered');
    expect(html).toContain('CUST-0001 — Pune Engineering');
    expect(html).toContain(`href="/sales/quotations/${QUOTATION.id}"`);
    expect(html).toContain('PE/PO/4411');
    expect(html).toContain('08 Dec 2026');
    expect(html).toContain('20 Dec 2026');
    expect(html).toContain('Net 30');
    expect(html).toContain('10.000 KG');
    expect(html).toContain('6.000 KG');
    expect(html).toContain('4.000 KG');
    expect(html).toContain('CGST');
    expect(html).not.toContain('IGST');
    expect(html).toContain('1,681.50');
    expect(html).toContain('Create delivery challan');
    expect(html).toContain(`href="/sales/delivery-challans/new?salesOrderId=${PARTLY.id}"`);
    expect(html).toContain('Cancel document');
    expect(html).not.toContain(`/sales/orders/${PARTLY.id}/edit`);
  });

  it('shows the subtotal and the total discount above the grand total', () => {
    const html = renderPage(
      `/sales/orders/${PARTLY.id}`,
      testSession([...ORDER_PERMISSIONS]),
      routes,
      withRecord(PARTLY),
    );
    // 10 × 150.00 = 1,500.00 at 5%
    expect(html).toContain('1,500.00');
    expect(html).toContain('-75.00');
    expect(html.indexOf('Subtotal')).toBeGreaterThan(-1);
    expect(html.indexOf('Subtotal')).toBeLessThan(html.indexOf('Grand total'));
  });

  it('offers no challan link on a delivered order or without the challan permission', () => {
    const delivered = renderPage(
      `/sales/orders/${DELIVERED.id}`,
      testSession([...ORDER_PERMISSIONS]),
      routes,
      withRecord(DELIVERED),
    );
    expect(delivered).toContain('Delivered');
    expect(delivered).not.toContain('Create delivery challan');
    const noRight = renderPage(
      `/sales/orders/${PARTLY.id}`,
      testSession(['sales.order.view']),
      routes,
      withRecord(PARTLY),
    );
    expect(noRight).not.toContain('Create delivery challan');
    expect(noRight).not.toContain('Cancel document');
    // Without the quotation right, the number shows without a link.
    expect(noRight).toContain('QUO-1226-0007');
    expect(noRight).not.toContain(`href="/sales/quotations/${QUOTATION.id}"`);
  });

  it('offers Edit, Delete and Post on a draft, and no number or challan link yet', () => {
    const html = renderPage(
      `/sales/orders/${DRAFT.id}`,
      testSession([...ORDER_PERMISSIONS]),
      routes,
      withRecord(DRAFT),
    );
    expect(html).toContain('Draft sales order');
    expect(html).toContain('Given when posted');
    expect(html).toContain(`href="/sales/orders/${DRAFT.id}/edit"`);
    expect(html).toContain('Delete');
    expect(html).toContain('Post');
    expect(html).not.toContain('Cancel document');
    expect(html).not.toContain('Create delivery challan');
  });

  it('shows "not found" for a malformed id', () => {
    const html = renderPage('/sales/orders/nope', testSession([], true), routes);
    expect(html).toContain('Not found');
  });
});

describe('Sales order form page', () => {
  const createRoutes: RouteObject[] = [
    { path: '/sales/orders/new', element: <SalesOrderCreatePage /> },
  ];

  it('opens a new draft dated today with one priced line and a preview', () => {
    const html = renderPage('/sales/orders/new', testSession([], true), createRoutes);
    expect(html).toContain('New sales order');
    for (const id of [
      'customerId',
      'quotationId',
      'documentDate',
      'expectedDeliveryDate',
      'customerPoNo',
      'customerPoDate',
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
    expect(html).toContain('Grand total (preview)');
    expect(html).toContain('Save draft');
  });

  it('starts from the quotation in ?quotationId= (its lines and amounts)', () => {
    const html = renderPage(
      `/sales/orders/new?quotationId=${QUOTATION.id}`,
      testSession([], true),
      createRoutes,
      (client) => {
        client.setQueryData(quotationApi.keys.detail(QUOTATION.id), QUOTATION);
      },
    );
    expect(html).toContain('New sales order');
    expect(html).toContain('value="10.000"');
    expect(html).toContain('value="150.00"');
    expect(html).toContain('value="5.00"');
    expect(html).toContain('KG');
    expect(html).toContain('1,681.50');
  });

  it('opens a draft with its lines', () => {
    const routes: RouteObject[] = [
      { path: '/sales/orders/:id/edit', element: <SalesOrderEditPage /> },
    ];
    const html = renderPage(
      `/sales/orders/${DRAFT.id}/edit`,
      testSession([], true),
      routes,
      withRecord(DRAFT),
    );
    expect(html).toContain('Edit draft sales order');
    expect(html).toContain('value="PE/PO/4411"');
    expect(html).toContain('value="10.000"');
    expect(html).toContain('1,681.50');
  });

  it('refuses to edit a posted order', () => {
    const routes: RouteObject[] = [
      { path: '/sales/orders/:id/edit', element: <SalesOrderEditPage /> },
    ];
    const html = renderPage(
      `/sales/orders/${PARTLY.id}/edit`,
      testSession([], true),
      routes,
      withRecord(PARTLY),
    );
    expect(html).toContain('can&#x27;t be edited');
    expect(html).not.toContain('id="lines[0].qty"');
  });
});

describe('sales order form values', () => {
  it('starts empty, or from a quotation: customer, payment term, linked lines', () => {
    expect(emptySalesOrderValues('2026-12-10', null)).toEqual({
      customerId: '',
      quotationId: '',
      documentDate: '2026-12-10',
      customerPoNo: '',
      customerPoDate: '',
      expectedDeliveryDate: '',
      paymentTermId: '',
      notes: '',
      lines: [
        { itemId: '', qty: '', rate: '', discountPct: '0', gstRate: '', quotationLineId: null },
      ],
    });
    expect(emptySalesOrderValues('2026-12-10', QUOTATION)).toMatchObject({
      customerId: CUSTOMER.id,
      quotationId: QUOTATION.id,
      paymentTermId: TERM.id,
      lines: linesFromQuotation(QUOTATION),
    });
    expect(linesFromQuotation(QUOTATION)).toEqual([
      {
        itemId: ROD.id,
        qty: '10.000',
        rate: '150.00',
        discountPct: '5.00',
        gstRate: '18',
        quotationLineId: QUOTATION.lines[0]?.id,
      },
    ]);
  });

  it('round-trips a draft: empty quotation / term → null, links kept, unlink clears them', () => {
    const values = toSalesOrderFormValues(DRAFT);
    expect(toSalesOrderInput(values)).toMatchObject({
      customerId: CUSTOMER.id,
      quotationId: QUOTATION.id,
      customerPoNo: 'PE/PO/4411',
      customerPoDate: '2026-12-08',
      expectedDeliveryDate: '2026-12-20',
      paymentTermId: TERM.id,
      lines: [{ itemId: ROD.id, qty: '10.000', quotationLineId: QUOTATION.lines[0]?.id }],
    });
    const cleared = toSalesOrderInput({
      ...values,
      quotationId: '',
      paymentTermId: '',
      lines: unlinkLines(values.lines),
    });
    expect(cleared).toMatchObject({ quotationId: null, paymentTermId: null });
    expect(cleared.lines[0]?.quotationLineId).toBeNull();
  });

  it('builds the delivery challan and quotation links', () => {
    expect(createChallanFromOrderPath(PARTLY.id)).toBe(
      `/sales/delivery-challans/new?salesOrderId=${PARTLY.id}`,
    );
    expect(salesOrderPaths.createFromQuotation(QUOTATION.id)).toBe(
      `/sales/orders/new?quotationId=${QUOTATION.id}`,
    );
  });
});

describe('sent quotation options', () => {
  it('lists numbered quotations once and keeps the one saved on the draft', () => {
    const row = { ...QUOTATION, lines: undefined };
    const page = {
      items: [row, row, { ...row, id: DRAFT.id, number: null }],
      total: 3,
      page: 1,
      pageSize: 50,
    };
    const known = { id: '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d', number: 'QUO-1126-0001' };
    expect(toSentQuotationOptions(page, known.id, known)).toEqual({
      items: [
        {
          id: QUOTATION.id,
          code: 'QUO-1226-0007',
          name: 'Pune Engineering, 09 Dec 2026',
          isActive: true,
        },
        { id: known.id, code: 'QUO-1126-0001', name: 'Saved on this order', isActive: true },
      ],
      truncated: false,
    });
    expect(toSentQuotationOptions({ ...page, total: 99 }, undefined, null).truncated).toBe(true);
  });
});
