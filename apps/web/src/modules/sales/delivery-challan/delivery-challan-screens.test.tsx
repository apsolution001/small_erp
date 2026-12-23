/**
 * Delivery challan screens without a browser (pages rendered to HTML, cache pre-filled), the form
 * value mapping and the open-SO dropdown.
 */
import type { DeliveryChallan, SalesOrder } from '@erp/shared';
import type { QueryClient } from '@tanstack/react-query';
import type { RouteObject } from 'react-router';
import { describe, expect, it } from 'vitest';
import { defaultListState } from '@/components/data-table/list-state';
import { todayIso } from '@/components/document/document-format';
import { toDocumentListQuery } from '@/components/document/document-list';
import { renderPage, testSession } from '@/components/document/document-screen-test-utils';
import { optionsQuery } from '@/core/options/options';
import { warehouseApi } from '@/modules/masters/warehouse/warehouse.api';
import { IN_KG } from '../sales-test-data';
import {
  DeliveryChallanCreatePage,
  NewDeliveryChallan,
  DeliveryChallanEditPage,
} from './DeliveryChallanFormPage';
import { DeliveryChallanListPage } from './DeliveryChallanListPage';
import { DeliveryChallanViewPage } from './DeliveryChallanViewPage';
import {
  deliveryChallanApi,
  deliveryChallanPaths,
  salesOrderPendingQuery,
  type SalesOrderPending,
} from './delivery-challan.api';
import {
  emptyDeliveryChallanValues,
  linesFromPending,
  nothingLeftMessage,
  remainingAfter,
  toDeliveryChallanFormValues,
  toDeliveryChallanInput,
  unlinkLines,
} from './delivery-challan-form';
import { toOpenSalesOrderOptions } from './open-sales-order-options';

const CUSTOMER = {
  id: '5b6c7d8e-9f0a-4b1c-8d2e-3f4a5b6c7d8e',
  code: 'CUST-0001',
  name: 'Pune Engineering',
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
const SO_ID = '9e8d7c6b-5a49-4382-9716-05f4e3d2c1b0';
const SO_LINE_ID = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';

const POSTED: DeliveryChallan = {
  id: '4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a',
  number: 'DCH-1226-0003',
  documentDate: '2026-12-09',
  notes: null,
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
  postedAt: '2026-12-09T11:00:00.000Z',
  cancelledAt: null,
  status: 'POSTED',
  customer: CUSTOMER,
  salesOrder: { id: SO_ID, number: 'SOR-1226-0007' },
  warehouse: WAREHOUSE,
  vehicleNo: 'MH12AB1234',
  transporter: 'Speed Logistics',
  lines: [
    {
      id: '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d',
      lineNo: 1,
      item: ROD,
      bin: null,
      qty: '4.000',
      enteredQty: '4.000',
      ...IN_KG,
      returnedQty: '1.000',
      salesOrderLineId: SO_LINE_ID,
    },
  ],
};
const DRAFT: DeliveryChallan = {
  ...POSTED,
  id: '8b9c0d1e-2f3a-4b4c-9d5e-6f7a8b9c0d1e',
  number: null,
  status: 'DRAFT',
  postedAt: null,
};

const SO_ROW: Omit<SalesOrder, 'lines' | 'editable'> = {
  id: SO_ID,
  number: 'SOR-1226-0007',
  documentDate: '2026-12-05',
  notes: null,
  createdAt: '2026-12-05T10:00:00.000Z',
  updatedAt: '2026-12-05T10:00:00.000Z',
  postedAt: '2026-12-05T11:00:00.000Z',
  cancelledAt: null,
  status: 'PARTLY_DELIVERED',
  customer: CUSTOMER,
  quotation: null,
  customerPoNo: null,
  customerPoDate: null,
  expectedDeliveryDate: null,
  paymentTerm: null,
  taxMode: 'INTRA',
  taxableTotal: '900.00',
  cgstTotal: '81.00',
  sgstTotal: '81.00',
  igstTotal: '0.00',
  grandTotal: '1062.00',
};
const PENDING: SalesOrderPending = {
  salesOrder: SO_ROW,
  lines: [
    {
      salesOrderLineId: SO_LINE_ID,
      item: ROD,
      pendingQty: '6.000',
      ...IN_KG,
      rate: '150.00',
      discountPct: '0.00',
      gstRate: 18,
    },
  ],
};

const withRecord = (challan: DeliveryChallan) => (client: QueryClient) => {
  client.setQueryData(deliveryChallanApi.keys.detail(challan.id), challan);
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

const DC_PERMISSIONS = [
  'sales.deliveryChallan.view',
  'sales.deliveryChallan.edit',
  'sales.deliveryChallan.post',
  'sales.deliveryChallan.cancel',
] as const;

describe('Delivery challan list page', () => {
  const routes: RouteObject[] = [
    { path: '/sales/delivery-challans', element: <DeliveryChallanListPage /> },
  ];

  it('shows number, date, customer, SO no., warehouse, vehicle and status', () => {
    const html = renderPage('/sales/delivery-challans', testSession([], true), routes, (client) => {
      client.setQueryData(deliveryChallanApi.keys.list(toDocumentListQuery(defaultListState())), {
        items: [POSTED, { ...DRAFT, salesOrder: null }],
        total: 2,
        page: 1,
        pageSize: 50,
      });
    });
    expect(html).toContain('DCH-1226-0003');
    expect(html).toContain('Draft');
    expect(html).toContain('09 Dec 2026');
    expect(html).toContain('Pune Engineering');
    expect(html).toContain('SOR-1226-0007');
    expect(html).toContain('Main store');
    expect(html).toContain('MH12AB1234');
    expect(html).toContain('Posted');
    expect(html).toContain('New delivery challan');
    expect(html).not.toContain('Show challans of every SO');
  });

  it('lists the challans of one SO from the URL and offers to show all', () => {
    const html = renderPage(
      deliveryChallanPaths.listForOrder(SO_ID),
      testSession([], true),
      routes,
      (client) => {
        client.setQueryData(
          deliveryChallanApi.keys.list(
            toDocumentListQuery(defaultListState(), { salesOrderId: SO_ID }),
          ),
          { items: [POSTED], total: 1, page: 1, pageSize: 50 },
        );
      },
    );
    expect(html).toContain('DCH-1226-0003');
    expect(html).toContain('Show challans of every SO');
  });

  it('hides New and Export without their permissions', () => {
    const html = renderPage(
      '/sales/delivery-challans',
      testSession(['sales.deliveryChallan.view']),
      routes,
    );
    expect(html).not.toContain('New delivery challan');
    expect(html).not.toContain('Export Excel');
  });
});

describe('Delivery challan view page', () => {
  const routes: RouteObject[] = [
    { path: '/sales/delivery-challans/:id', element: <DeliveryChallanViewPage /> },
  ];

  it('shows a posted challan with Cancel, Create invoice, Return goods and a link to its SO', () => {
    const html = renderPage(
      `/sales/delivery-challans/${POSTED.id}`,
      testSession([
        ...DC_PERMISSIONS,
        'sales.invoice.create',
        'sales.return.create',
        'sales.order.view',
      ]),
      routes,
      withRecord(POSTED),
    );
    expect(html).toContain('DCH-1226-0003');
    expect(html).toContain('MAIN — Main store');
    expect(html).toContain('MH12AB1234');
    expect(html).toContain('Speed Logistics');
    expect(html).toContain(`href="/sales/orders/${SO_ID}"`);
    expect(html).toContain('4.000 KG');
    expect(html).toContain('1.000 KG');
    expect(html).toContain('Cancel document');
    expect(html).toContain(`href="/sales/invoices/new?deliveryChallanId=${POSTED.id}"`);
    expect(html).toContain(`href="/sales/returns/new?deliveryChallanId=${POSTED.id}"`);
    expect(html).not.toContain(`/sales/delivery-challans/${POSTED.id}/edit`);
  });

  it('shows the SO number as text without sales.order.view, and no next steps without rights', () => {
    const html = renderPage(
      `/sales/delivery-challans/${POSTED.id}`,
      testSession([...DC_PERMISSIONS]),
      routes,
      withRecord(POSTED),
    );
    expect(html).toContain('SOR-1226-0007');
    expect(html).not.toContain(`href="/sales/orders/${SO_ID}"`);
    expect(html).not.toContain('Create invoice');
    expect(html).not.toContain('Return goods');
  });

  it('offers Edit, Delete and Post on a draft, and no invoice or return', () => {
    const html = renderPage(
      `/sales/delivery-challans/${DRAFT.id}`,
      testSession([...DC_PERMISSIONS, 'sales.invoice.create', 'sales.return.create']),
      routes,
      withRecord(DRAFT),
    );
    expect(html).toContain('Draft delivery challan');
    expect(html).toContain(`href="/sales/delivery-challans/${DRAFT.id}/edit"`);
    expect(html).toContain('Delete');
    expect(html).toContain('Post');
    expect(html).not.toContain('Create invoice');
    expect(html).not.toContain('Return goods');
    expect(html).not.toContain('Cancel document');
  });

  it('a cancelled challan has no actions', () => {
    const cancelled: DeliveryChallan = {
      ...POSTED,
      status: 'CANCELLED',
      cancelledAt: '2026-12-10T09:00:00.000Z',
    };
    const html = renderPage(
      `/sales/delivery-challans/${cancelled.id}`,
      testSession([...DC_PERMISSIONS, 'sales.invoice.create', 'sales.return.create']),
      routes,
      withRecord(cancelled),
    );
    expect(html).toContain('Cancelled');
    expect(html).not.toContain('Cancel document');
    expect(html).not.toContain('Create invoice');
  });

  it('offers Print / Download PDF only with sales.deliveryChallan.print, on a draft too', () => {
    for (const record of [POSTED, DRAFT]) {
      const allowed = renderPage(
        `/sales/delivery-challans/${record.id}`,
        testSession(['sales.deliveryChallan.view', 'sales.deliveryChallan.print']),
        routes,
        withRecord(record),
      );
      expect(allowed).toContain('Print / Download PDF');
    }
    const denied = renderPage(
      `/sales/delivery-challans/${POSTED.id}`,
      testSession([...DC_PERMISSIONS]),
      routes,
      withRecord(POSTED),
    );
    expect(denied).not.toContain('Print / Download PDF');
  });
});

describe('Delivery challan form page', () => {
  const createRoutes: RouteObject[] = [
    { path: '/sales/delivery-challans/new', element: <DeliveryChallanCreatePage /> },
  ];

  it('waits for the warehouse list before opening', () => {
    const html = renderPage('/sales/delivery-challans/new', testSession([], true), createRoutes);
    expect(html).toContain('data-slot="skeleton"');
    expect(html).not.toContain('id="warehouseId"');
  });

  it('opens dated today with the only active warehouse chosen and qty-only lines', () => {
    const html = renderPage(
      '/sales/delivery-challans/new',
      testSession([], true),
      createRoutes,
      withOneWarehouse,
    );
    expect(html).toContain('New delivery challan');
    for (const id of [
      'customerId',
      'salesOrderId',
      'documentDate',
      'warehouseId',
      'vehicleNo',
      'transporter',
      'notes',
      'lines[0].itemId',
      'lines[0].qty',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).not.toContain('id="lines[0].rate"');
    expect(html).toContain(`value="${todayIso()}"`);
    expect(html).toContain('MAIN — Main store');
    expect(html).not.toContain('Remaining on SO');
  });

  it('opened from an SO, fills the SO lines with their pending quantity', () => {
    const html = renderPage(
      deliveryChallanPaths.createFromOrder(SO_ID),
      testSession([], true),
      [
        {
          path: '/sales/delivery-challans/new',
          element: <NewDeliveryChallan fromOrder={PENDING} />,
        },
      ],
      (client) => {
        withOneWarehouse(client);
        client.setQueryData(salesOrderPendingQuery(SO_ID).queryKey, PENDING);
      },
    );
    expect(html).toContain('value="6.000"');
    expect(html).toContain('ITEM-0001 — Steel rod');
    expect(html).toContain('Remaining on SO');
    // The whole rest is filled in, so nothing stays after this challan.
    expect(html).toContain('0.000 KG after this');
    expect(html).toContain('6.000 KG');
    // The SO line's item is fixed: shown as text, no item picker for that line.
    expect(html).not.toContain('Choose an item');
  });

  it('opened from an SO, never fills the form with remembered quantities', () => {
    const html = renderPage(
      deliveryChallanPaths.createFromOrder(SO_ID),
      testSession([], true),
      createRoutes,
      (client) => {
        withOneWarehouse(client);
        client.setQueryData(salesOrderPendingQuery(SO_ID).queryKey, PENDING);
      },
    );
    expect(html).not.toContain('value="6.000"');
  });

  it('works out what stays on the SO after the typed quantity', () => {
    expect(remainingAfter('900.000', '100')).toBe('800.000');
    expect(remainingAfter('900.000', null)).toBe('900.000');
    expect(remainingAfter('900.000', '900')).toBe('0.000');
    expect(remainingAfter('900.000', '901')).toBe('-1.000');
    expect(remainingAfter('0.300', '0.1')).toBe('0.200');
  });

  it('says why no lines are filled when nothing is left on the SO', () => {
    const nothing = { ...PENDING, lines: [] };
    const html = renderPage(
      '/sales/delivery-challans/new',
      testSession([], true),
      [
        {
          path: '/sales/delivery-challans/new',
          element: <NewDeliveryChallan fromOrder={nothing} />,
        },
      ],
      withOneWarehouse,
    );
    expect(html).toContain('Nothing is left to deliver on');
    expect(nothingLeftMessage(PENDING)).toBeNull();
    expect(nothingLeftMessage(null)).toBeNull();
  });

  it('refuses to edit a posted challan and opens a draft with its values', () => {
    const editRoutes: RouteObject[] = [
      { path: '/sales/delivery-challans/:id/edit', element: <DeliveryChallanEditPage /> },
    ];
    const posted = renderPage(
      `/sales/delivery-challans/${POSTED.id}/edit`,
      testSession([], true),
      editRoutes,
      withRecord(POSTED),
    );
    expect(posted).toContain('can&#x27;t be edited');

    const draft = renderPage(
      `/sales/delivery-challans/${DRAFT.id}/edit`,
      testSession([], true),
      editRoutes,
      withRecord(DRAFT),
    );
    expect(draft).toContain('Edit draft delivery challan');
    expect(draft).toContain('value="MH12AB1234"');
    expect(draft).toContain('value="Speed Logistics"');
    expect(draft).toContain('value="4.000"');
  });
});

describe('delivery challan form values', () => {
  it('starts empty, or from an SO with its customer and pending lines', () => {
    expect(emptyDeliveryChallanValues('2026-12-09', null, null)).toEqual({
      customerId: '',
      salesOrderId: '',
      documentDate: '2026-12-09',
      warehouseId: '',
      vehicleNo: '',
      transporter: '',
      notes: '',
      lines: [{ itemId: '', binId: '', qty: '', uomId: null, salesOrderLineId: null }],
    });
    expect(emptyDeliveryChallanValues('2026-12-09', WAREHOUSE.id, PENDING)).toMatchObject({
      customerId: CUSTOMER.id,
      salesOrderId: SO_ID,
      warehouseId: WAREHOUSE.id,
      lines: [{ itemId: ROD.id, qty: '6.000', uomId: null, salesOrderLineId: SO_LINE_ID }],
    });
    expect(linesFromPending({ ...PENDING, lines: [] })).toEqual([]);
  });

  it('round-trips a draft; an empty SO is sent as null', () => {
    const values = toDeliveryChallanFormValues(DRAFT);
    expect(toDeliveryChallanInput(values)).toEqual({
      customerId: CUSTOMER.id,
      salesOrderId: SO_ID,
      documentDate: '2026-12-09',
      warehouseId: WAREHOUSE.id,
      vehicleNo: 'MH12AB1234',
      transporter: 'Speed Logistics',
      notes: '',
      lines: [
        { itemId: ROD.id, binId: null, qty: '4.000', uomId: null, salesOrderLineId: SO_LINE_ID },
      ],
    });
    expect(
      toDeliveryChallanInput({ ...values, salesOrderId: '', lines: unlinkLines(values.lines) }),
    ).toMatchObject({
      salesOrderId: null,
      lines: [{ salesOrderLineId: null }],
    });
  });
});

describe('toOpenSalesOrderOptions', () => {
  const page = (items: Omit<SalesOrder, 'lines' | 'editable'>[], total = items.length) => ({
    items,
    total,
    page: 1,
    pageSize: 50,
  });
  const OLDER = {
    ...SO_ROW,
    id: '0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d',
    number: 'SOR-1126-0001',
    documentDate: '2026-11-02',
    status: 'CONFIRMED' as const,
  };

  it('merges CONFIRMED and PARTLY_DELIVERED, newest first, labelled by number', () => {
    const result = toOpenSalesOrderOptions([page([OLDER]), page([SO_ROW])], undefined, null);
    expect(result.items.map((option) => option.code)).toEqual(['SOR-1226-0007', 'SOR-1126-0001']);
    expect(result.items[0]).toEqual({
      id: SO_ID,
      code: 'SOR-1226-0007',
      name: 'Pune Engineering, 05 Dec 2026',
      isActive: true,
    });
    expect(result.truncated).toBe(false);
  });

  it('keeps the SO saved on the challan even when it is no longer open', () => {
    const known = { id: OLDER.id, number: 'SOR-1126-0001' };
    const result = toOpenSalesOrderOptions([page([]), page([SO_ROW])], OLDER.id, known);
    expect(result.items.map((option) => option.id)).toEqual([SO_ID, OLDER.id]);
  });

  it('says when more SOs match than were sent', () => {
    expect(toOpenSalesOrderOptions([page([SO_ROW], 80), page([])], undefined, null).truncated).toBe(
      true,
    );
  });
});
