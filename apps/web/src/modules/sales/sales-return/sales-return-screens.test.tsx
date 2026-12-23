/**
 * Sales return screens without a browser (pages rendered to HTML, cache pre-filled), the form
 * value mapping (rows left empty are not sent; server line errors go back to their rows) and the
 * posted-challan dropdown.
 */
import type { DeliveryChallan, SalesReturn } from '@erp/shared';
import type { QueryClient } from '@tanstack/react-query';
import type { RouteObject } from 'react-router';
import { describe, expect, it } from 'vitest';
import { defaultListState } from '@/components/data-table/list-state';
import { todayIso } from '@/components/document/document-format';
import { toDocumentListQuery } from '@/components/document/document-list';
import { renderPage, testSession } from '@/components/document/document-screen-test-utils';
import { IN_KG, IN_NOS } from '../sales-test-data';
import { toPostedChallanOptions } from './posted-challan-options';
import { SalesReturnCreatePage, SalesReturnEditPage } from './SalesReturnFormPage';
import { SalesReturnListPage } from './SalesReturnListPage';
import { SalesReturnViewPage } from './SalesReturnViewPage';
import {
  returnableQuery,
  salesReturnApi,
  type DeliveryChallanReturnable,
} from './sales-return.api';
import {
  emptySalesReturnValues,
  isNothingToReturn,
  toFormLineErrors,
  toSalesReturnFormValues,
  toSalesReturnSubmission,
} from './sales-return-form';

const CUSTOMER = {
  id: '5b6c7d8e-9f0a-4b1c-8d2e-3f4a5b6c7d8e',
  code: 'CUS-0001',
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
const BOLT = {
  id: '2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e',
  code: 'ITEM-0002',
  name: 'Bolt',
  uomCode: 'NOS',
  uomDecimals: 0,
};
const CHALLAN_ID = '4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a';
const ROD_LINE = '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d';
const BOLT_LINE = '8a9b0c1d-2e3f-4a4b-9c5d-6e7f8a9b0c1d';

const CHALLAN_ROW: Omit<DeliveryChallan, 'lines'> = {
  id: CHALLAN_ID,
  number: 'DCH-1226-0003',
  documentDate: '2026-12-08',
  notes: null,
  createdAt: '2026-12-08T10:00:00.000Z',
  updatedAt: '2026-12-08T10:00:00.000Z',
  postedAt: '2026-12-08T11:00:00.000Z',
  cancelledAt: null,
  status: 'POSTED',
  customer: CUSTOMER,
  salesOrder: null,
  warehouse: WAREHOUSE,
  vehicleNo: null,
  transporter: null,
};

const RETURNABLE: DeliveryChallanReturnable = {
  deliveryChallan: CHALLAN_ROW,
  lines: [
    { deliveryChallanLineId: ROD_LINE, item: ROD, bin: null, returnableQty: '3.000', ...IN_KG },
    { deliveryChallanLineId: BOLT_LINE, item: BOLT, bin: null, returnableQty: '10.000', ...IN_NOS },
  ],
};

const POSTED: SalesReturn = {
  id: 'e1f2a3b4-c5d6-4e7f-8a9b-0c1d2e3f4a5b',
  number: 'SRT-1226-0001',
  documentDate: '2026-12-09',
  notes: null,
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
  postedAt: '2026-12-09T11:00:00.000Z',
  cancelledAt: null,
  status: 'POSTED',
  customer: CUSTOMER,
  deliveryChallan: { id: CHALLAN_ID, number: 'DCH-1226-0003' },
  warehouse: WAREHOUSE,
  reason: 'Damaged in transit',
  lines: [
    {
      id: 'f1a2b3c4-d5e6-4f7a-8b9c-0d1e2f3a4b5c',
      lineNo: 1,
      item: ROD,
      bin: null,
      qty: '1.000',
      enteredQty: '1.000',
      ...IN_KG,
      deliveryChallanLineId: ROD_LINE,
    },
  ],
};
const DRAFT: SalesReturn = {
  ...POSTED,
  id: 'a2b3c4d5-e6f7-4a8b-9c0d-1e2f3a4b5c6d',
  number: null,
  status: 'DRAFT',
  postedAt: null,
};

const withRecord = (record: SalesReturn) => (client: QueryClient) => {
  client.setQueryData(salesReturnApi.keys.detail(record.id), record);
};
const withReturnable = (client: QueryClient) => {
  client.setQueryData(returnableQuery(CHALLAN_ID).queryKey, RETURNABLE);
};

const RETURN_PERMISSIONS = [
  'sales.return.view',
  'sales.return.edit',
  'sales.return.post',
  'sales.return.cancel',
] as const;

describe('Sales return list page', () => {
  it('shows number, date, customer, challan no., warehouse and status', () => {
    const html = renderPage(
      '/sales/returns',
      testSession([], true),
      [{ path: '/sales/returns', element: <SalesReturnListPage /> }],
      (client) => {
        client.setQueryData(salesReturnApi.keys.list(toDocumentListQuery(defaultListState())), {
          items: [POSTED, DRAFT],
          total: 2,
          page: 1,
          pageSize: 50,
        });
      },
    );
    expect(html).toContain('SRT-1226-0001');
    expect(html).toContain('Draft');
    expect(html).toContain('09 Dec 2026');
    expect(html).toContain('Pune Engineering');
    expect(html).toContain('DCH-1226-0003');
    expect(html).toContain('Main store');
    expect(html).toContain('Posted');
    expect(html).toContain('New sales return');
    expect(html).toContain('aria-label="Status"');
  });

  it('hides New and Export without the permissions', () => {
    const html = renderPage('/sales/returns', testSession(['sales.return.view']), [
      { path: '/sales/returns', element: <SalesReturnListPage /> },
    ]);
    expect(html).toContain('Sales returns');
    expect(html).not.toContain('New sales return');
    expect(html).not.toContain('Export Excel');
  });
});

describe('Sales return view page', () => {
  const routes: RouteObject[] = [{ path: '/sales/returns/:id', element: <SalesReturnViewPage /> }];

  it('shows a posted return with its challan link, warehouse, reason, lines and Cancel', () => {
    const html = renderPage(
      `/sales/returns/${POSTED.id}`,
      testSession([...RETURN_PERMISSIONS, 'sales.deliveryChallan.view']),
      routes,
      withRecord(POSTED),
    );
    expect(html).toContain('SRT-1226-0001');
    expect(html).toContain(`href="/sales/delivery-challans/${CHALLAN_ID}"`);
    expect(html).toContain('CUS-0001 — Pune Engineering');
    expect(html).toContain('MAIN — Main store');
    expect(html).toContain('Damaged in transit');
    expect(html).toContain('1.000 KG');
    expect(html).toContain('Cancel document');
    expect(html).not.toContain(`/sales/returns/${POSTED.id}/edit`);
  });

  it('shows the challan number as text without sales.deliveryChallan.view; a draft offers Edit and Post', () => {
    const html = renderPage(
      `/sales/returns/${DRAFT.id}`,
      testSession([...RETURN_PERMISSIONS]),
      routes,
      withRecord(DRAFT),
    );
    expect(html).toContain('Draft sales return');
    expect(html).toContain('DCH-1226-0003');
    expect(html).not.toContain(`href="/sales/delivery-challans/${CHALLAN_ID}"`);
    expect(html).toContain(`href="/sales/returns/${DRAFT.id}/edit"`);
    expect(html).toContain('Post');
    expect(html).not.toContain('Cancel document');
  });
});

describe('Sales return form page', () => {
  const createRoutes: RouteObject[] = [
    { path: '/sales/returns/new', element: <SalesReturnCreatePage /> },
  ];

  it('opens dated today with a challan picker and no lines until a challan is chosen', () => {
    const html = renderPage('/sales/returns/new', testSession([], true), createRoutes);
    expect(html).toContain('New sales return');
    for (const id of ['deliveryChallanId', 'documentDate', 'reason', 'notes']) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain(`value="${todayIso()}"`);
    expect(html).toContain('No lines yet.');
    expect(html).not.toContain('Add line');
  });

  it('opened from a challan, lists its returnable lines (items fixed) with customer and warehouse', () => {
    const html = renderPage(
      `/sales/returns/new?deliveryChallanId=${CHALLAN_ID}`,
      testSession([], true),
      createRoutes,
      withReturnable,
    );
    expect(html).toContain('ITEM-0001 — Steel rod');
    expect(html).toContain('ITEM-0002 — Bolt');
    expect(html).toContain('Returnable');
    expect(html).toContain('3.000 KG');
    expect(html).toContain('10 NOS');
    expect(html).toContain('CUS-0001 — Pune Engineering');
    expect(html).toContain('MAIN — Main store');
    expect(html).toContain('id="lines[1].qty"');
    expect(html).not.toContain('Choose an item');
    expect(html).not.toContain('Add line');
    expect(html).not.toContain('Remove line');
  });

  it('refuses to edit a posted return and opens a draft with its quantities', () => {
    const editRoutes: RouteObject[] = [
      { path: '/sales/returns/:id/edit', element: <SalesReturnEditPage /> },
    ];
    const posted = renderPage(
      `/sales/returns/${POSTED.id}/edit`,
      testSession([], true),
      editRoutes,
      withRecord(POSTED),
    );
    expect(posted).toContain('can&#x27;t be edited');

    const draft = renderPage(
      `/sales/returns/${DRAFT.id}/edit`,
      testSession([], true),
      editRoutes,
      (client) => {
        withRecord(DRAFT)(client);
        withReturnable(client);
      },
    );
    expect(draft).toContain('Edit draft sales return');
    expect(draft).toContain('value="Damaged in transit"');
    expect(draft).toContain('value="1.000"');
    expect(draft).toContain('ITEM-0002 — Bolt');
  });
});

describe('sales return form values', () => {
  it('starts with no rows, or one empty row per returnable challan line', () => {
    expect(emptySalesReturnValues('2026-12-09', null)).toEqual({
      deliveryChallanId: '',
      documentDate: '2026-12-09',
      reason: '',
      notes: '',
      lines: [],
    });
    expect(emptySalesReturnValues('2026-12-09', RETURNABLE)).toMatchObject({
      deliveryChallanId: CHALLAN_ID,
      lines: [
        { itemId: ROD.id, qty: '', uomId: null, deliveryChallanLineId: ROD_LINE },
        { itemId: BOLT.id, qty: '', uomId: null, deliveryChallanLineId: BOLT_LINE },
      ],
    });
  });

  it('edits a draft over the challan rows and keeps a draft line no longer returnable', () => {
    expect(toSalesReturnFormValues(DRAFT, RETURNABLE).lines).toEqual([
      { itemId: ROD.id, qty: '1.000', uomId: null, deliveryChallanLineId: ROD_LINE, binId: '' },
      { itemId: BOLT.id, qty: '', uomId: null, deliveryChallanLineId: BOLT_LINE, binId: '' },
    ]);
    const onlyBolt = { ...RETURNABLE, lines: RETURNABLE.lines.slice(1) };
    expect(toSalesReturnFormValues(DRAFT, onlyBolt).lines).toEqual([
      { itemId: BOLT.id, qty: '', uomId: null, deliveryChallanLineId: BOLT_LINE, binId: '' },
      { itemId: ROD.id, qty: '1.000', uomId: null, deliveryChallanLineId: ROD_LINE, binId: '' },
    ]);
    expect(toSalesReturnFormValues(DRAFT, undefined).lines).toEqual([
      { itemId: ROD.id, qty: '1.000', uomId: null, deliveryChallanLineId: ROD_LINE, binId: '' },
    ]);
  });

  it('treats empty and zero quantities as nothing to return, anything else is sent', () => {
    for (const qty of ['', '  ', '0', '0.000', '.0']) expect(isNothingToReturn(qty)).toBe(true);
    for (const qty of ['1', '0.5', 'abc', '-0', '.']) expect(isNothingToReturn(qty)).toBe(false);
  });

  it('sends only the rows being returned and maps the server line errors back to them', () => {
    const values = {
      ...emptySalesReturnValues('2026-12-09', RETURNABLE),
      reason: 'Damaged',
      lines: [
        { itemId: ROD.id, qty: '0', uomId: null, deliveryChallanLineId: ROD_LINE, binId: '' },
        { itemId: BOLT.id, qty: '4', uomId: null, deliveryChallanLineId: BOLT_LINE, binId: '' },
      ],
    };
    const { input, formIndexOf } = toSalesReturnSubmission(values);
    expect(input).toEqual({
      deliveryChallanId: CHALLAN_ID,
      documentDate: '2026-12-09',
      reason: 'Damaged',
      notes: '',
      lines: [{ deliveryChallanLineId: BOLT_LINE, qty: '4', uomId: null, binId: null }],
    });
    expect(formIndexOf).toEqual([1]);
    expect(
      toFormLineErrors(
        { 'lines[0].qty': 'Only 3 NOS can still be returned.', lines: 'Add at least one line.' },
        formIndexOf,
      ),
    ).toEqual({
      'lines[1].qty': 'Only 3 NOS can still be returned.',
      lines: 'Add at least one line.',
    });
  });
});

describe('toPostedChallanOptions', () => {
  it('labels posted challans by number and keeps the saved challan', () => {
    const page = { items: [CHALLAN_ROW], total: 1, page: 1, pageSize: 50 };
    expect(toPostedChallanOptions(page, undefined, null, 'Saved')).toEqual({
      items: [
        {
          id: CHALLAN_ID,
          code: 'DCH-1226-0003',
          name: 'Pune Engineering, 08 Dec 2026',
          isActive: true,
        },
      ],
      truncated: false,
    });
    const known = { id: 'b0c1d2e3-f4a5-4b6c-8d7e-9f0a1b2c3d4e', number: 'DCH-1126-0001' };
    expect(
      toPostedChallanOptions(page, known.id, known, 'Saved on this return').items,
    ).toHaveLength(2);
    expect(toPostedChallanOptions(page, known.id, null, '').items).toHaveLength(1);
    expect(toPostedChallanOptions({ ...page, total: 70 }, undefined, null, '').truncated).toBe(
      true,
    );
  });
});
