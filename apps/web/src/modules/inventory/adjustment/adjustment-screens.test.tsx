/**
 * Stock adjustment screens without a browser (pages rendered to HTML, cache pre-filled) and the form
 * value mapping.
 */
import type { StockAdjustment } from '@erp/shared';
import type { QueryClient } from '@tanstack/react-query';
import type { RouteObject } from 'react-router';
import { describe, expect, it } from 'vitest';
import { defaultListState } from '@/components/data-table/list-state';
import { toDocumentListQuery } from '@/components/document/document-list';
import { renderPage, testSession } from '@/components/document/document-screen-test-utils';
import { optionsQuery } from '@/core/options/options';
import { warehouseApi } from '@/modules/masters/warehouse/warehouse.api';
import { stockAdjustmentApi } from './adjustment.api';
import {
  emptyStockAdjustmentValues,
  toStockAdjustmentFormValues,
  toStockAdjustmentInput,
} from './adjustment-form';
import { StockAdjustmentCreatePage, StockAdjustmentEditPage } from './StockAdjustmentFormPage';
import { StockAdjustmentListPage } from './StockAdjustmentListPage';
import { StockAdjustmentViewPage } from './StockAdjustmentViewPage';

const WAREHOUSE = { id: '6c7d8e9f-0a1b-4c2d-9e3f-4a5b6c7d8e9f', code: 'MAIN', name: 'Main store' };
const ROD = {
  id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f',
  code: 'ITEM-0001',
  name: 'Steel rod',
  uomCode: 'KG',
  uomDecimals: 3,
};
const BOLT = {
  id: '5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a8b',
  code: 'ITEM-0002',
  name: 'Bolt',
  uomCode: 'NOS',
  uomDecimals: 0,
};

const POSTED: StockAdjustment = {
  id: '4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a',
  number: 'ADJ-1226-0002',
  documentDate: '2026-12-05',
  notes: null,
  createdAt: '2026-12-05T10:00:00.000Z',
  updatedAt: '2026-12-05T10:00:00.000Z',
  postedAt: '2026-12-05T11:00:00.000Z',
  cancelledAt: null,
  status: 'POSTED',
  warehouse: WAREHOUSE,
  reason: 'DAMAGE',
  lines: [
    {
      id: '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d',
      lineNo: 1,
      item: ROD,
      bin: null,
      qty: '2.500',
      direction: 'OUT',
    },
    {
      id: '9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e2f',
      lineNo: 2,
      item: BOLT,
      bin: null,
      qty: '10.000',
      direction: 'IN',
    },
  ],
};
const DRAFT: StockAdjustment = {
  ...POSTED,
  id: '8b9c0d1e-2f3a-4b4c-9d5e-6f7a8b9c0d1e',
  number: null,
  status: 'DRAFT',
  postedAt: null,
  reason: 'COUNT_DIFFERENCE',
};

const withRecord = (adjustment: StockAdjustment) => (client: QueryClient) => {
  client.setQueryData(stockAdjustmentApi.keys.detail(adjustment.id), adjustment);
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

const PERMISSIONS = [
  'inventory.adjustment.view',
  'inventory.adjustment.edit',
  'inventory.adjustment.post',
  'inventory.adjustment.cancel',
] as const;

describe('Stock adjustment list page', () => {
  const routes: RouteObject[] = [
    { path: '/inventory/adjustments', element: <StockAdjustmentListPage /> },
  ];

  it('shows number, date, warehouse, reason and status with a reason filter', () => {
    const html = renderPage('/inventory/adjustments', testSession([], true), routes, (client) => {
      client.setQueryData(stockAdjustmentApi.keys.list(toDocumentListQuery(defaultListState())), {
        items: [POSTED, DRAFT],
        total: 2,
        page: 1,
        pageSize: 50,
      });
    });
    expect(html).toContain('ADJ-1226-0002');
    expect(html).toContain('05 Dec 2026');
    expect(html).toContain('Main store');
    expect(html).toContain('Damage');
    expect(html).toContain('Count difference');
    expect(html).toContain('New stock adjustment');
    expect(html).toContain('aria-label="Reason"');
    expect(html).toContain('aria-label="Status"');
  });

  it('sends the reason from the URL to the API', () => {
    const state = { ...defaultListState(), filters: { reason: 'EXPIRED' } };
    const html = renderPage(
      '/inventory/adjustments?reason=EXPIRED',
      testSession([], true),
      routes,
      (client) => {
        client.setQueryData(stockAdjustmentApi.keys.list(toDocumentListQuery(state)), {
          items: [{ ...POSTED, reason: 'EXPIRED' }],
          total: 1,
          page: 1,
          pageSize: 50,
        });
      },
    );
    expect(html).toContain('ADJ-1226-0002');
    expect(html).toContain('Expired');
  });
});

describe('Stock adjustment view page', () => {
  const routes: RouteObject[] = [
    { path: '/inventory/adjustments/:id', element: <StockAdjustmentViewPage /> },
  ];

  it('shows the reason and each line as add or remove, in its unit', () => {
    const html = renderPage(
      `/inventory/adjustments/${POSTED.id}`,
      testSession([...PERMISSIONS]),
      routes,
      withRecord(POSTED),
    );
    expect(html).toContain('ADJ-1226-0002');
    expect(html).toContain('Damage');
    expect(html).toContain('Remove');
    expect(html).toContain('Add');
    expect(html).toContain('2.500 KG');
    expect(html).toContain('10 NOS');
    expect(html).toContain('Cancel document');
  });

  it('offers Edit, Delete and Post on a draft', () => {
    const html = renderPage(
      `/inventory/adjustments/${DRAFT.id}`,
      testSession([...PERMISSIONS]),
      routes,
      withRecord(DRAFT),
    );
    expect(html).toContain('Draft stock adjustment');
    expect(html).toContain(`href="/inventory/adjustments/${DRAFT.id}/edit"`);
    expect(html).toContain('Post');
    expect(html).not.toContain('Cancel document');
  });
});

describe('Stock adjustment form page', () => {
  it('opens with the reason select and add / remove per line', () => {
    const html = renderPage(
      '/inventory/adjustments/new',
      testSession([], true),
      [{ path: '/inventory/adjustments/new', element: <StockAdjustmentCreatePage /> }],
      withOneWarehouse,
    );
    expect(html).toContain('New stock adjustment');
    for (const id of [
      'documentDate',
      'warehouseId',
      'reason',
      'notes',
      'lines[0].itemId',
      'lines[0].direction',
      'lines[0].qty',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('Choose a reason');
    expect(html).toContain('MAIN — Main store');
  });

  it('opens a draft with its values and refuses a posted one', () => {
    const editRoutes: RouteObject[] = [
      { path: '/inventory/adjustments/:id/edit', element: <StockAdjustmentEditPage /> },
    ];
    const draft = renderPage(
      `/inventory/adjustments/${DRAFT.id}/edit`,
      testSession([], true),
      editRoutes,
      withRecord(DRAFT),
    );
    expect(draft).toContain('Edit draft stock adjustment');
    expect(draft).toContain('value="2.500"');

    const posted = renderPage(
      `/inventory/adjustments/${POSTED.id}/edit`,
      testSession([], true),
      editRoutes,
      withRecord(POSTED),
    );
    expect(posted).toContain('can&#x27;t be edited');
  });
});

describe('stock adjustment form values', () => {
  it('starts with no reason and an unchosen direction', () => {
    expect(emptyStockAdjustmentValues('2026-12-09', WAREHOUSE.id)).toEqual({
      documentDate: '2026-12-09',
      warehouseId: WAREHOUSE.id,
      reason: '',
      notes: '',
      lines: [{ itemId: '', binId: '', direction: '', qty: '' }],
    });
  });

  it('round-trips a draft into the API input', () => {
    expect(toStockAdjustmentInput(toStockAdjustmentFormValues(DRAFT))).toEqual({
      documentDate: '2026-12-05',
      warehouseId: WAREHOUSE.id,
      reason: 'COUNT_DIFFERENCE',
      notes: '',
      lines: [
        { itemId: ROD.id, binId: null, direction: 'OUT', qty: '2.500' },
        { itemId: BOLT.id, binId: null, direction: 'IN', qty: '10.000' },
      ],
    });
  });
});
