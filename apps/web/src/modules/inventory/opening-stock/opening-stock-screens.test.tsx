/**
 * Opening stock screens without a browser (pages rendered to HTML, cache pre-filled) and the form
 * value mapping.
 */
import type { OpeningStock } from '@erp/shared';
import type { QueryClient } from '@tanstack/react-query';
import type { RouteObject } from 'react-router';
import { describe, expect, it } from 'vitest';
import { defaultListState } from '@/components/data-table/list-state';
import { todayIso } from '@/components/document/document-format';
import { toDocumentListQuery } from '@/components/document/document-list';
import { renderPage, testSession } from '@/components/document/document-screen-test-utils';
import { optionsQuery } from '@/core/options/options';
import { warehouseApi } from '@/modules/masters/warehouse/warehouse.api';
import { StockDocumentLines } from '../StockDocumentLines';
import { openingStockApi } from './opening-stock.api';
import {
  emptyOpeningStockValues,
  toOpeningStockFormValues,
  toOpeningStockInput,
} from './opening-stock-form';
import { OpeningStockCreatePage, OpeningStockEditPage } from './OpeningStockFormPage';
import { OpeningStockListPage } from './OpeningStockListPage';
import { OpeningStockViewPage } from './OpeningStockViewPage';

const WAREHOUSE = { id: '6c7d8e9f-0a1b-4c2d-9e3f-4a5b6c7d8e9f', code: 'MAIN', name: 'Main store' };
const ROD = {
  id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f',
  code: 'ITEM-0001',
  name: 'Steel rod',
  uomCode: 'KG',
  uomDecimals: 3,
};

const POSTED: OpeningStock = {
  id: '4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a',
  number: 'OPS-1226-0001',
  documentDate: '2026-12-01',
  notes: 'Counted on 30 Nov',
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  postedAt: '2026-12-01T11:00:00.000Z',
  cancelledAt: null,
  status: 'POSTED',
  warehouse: WAREHOUSE,
  lines: [
    { id: '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d', lineNo: 1, item: ROD, bin: null, qty: '125.500' },
  ],
};
const DRAFT: OpeningStock = {
  ...POSTED,
  id: '8b9c0d1e-2f3a-4b4c-9d5e-6f7a8b9c0d1e',
  number: null,
  status: 'DRAFT',
  postedAt: null,
};

const withRecord = (document: OpeningStock) => (client: QueryClient) => {
  client.setQueryData(openingStockApi.keys.detail(document.id), document);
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
  'inventory.openingStock.view',
  'inventory.openingStock.edit',
  'inventory.openingStock.post',
  'inventory.openingStock.cancel',
] as const;

describe('Opening stock list page', () => {
  const routes: RouteObject[] = [
    { path: '/inventory/opening-stock', element: <OpeningStockListPage /> },
  ];

  it('shows number, date, warehouse and status with the status, warehouse and date filters', () => {
    const html = renderPage('/inventory/opening-stock', testSession([], true), routes, (client) => {
      client.setQueryData(openingStockApi.keys.list(toDocumentListQuery(defaultListState())), {
        items: [POSTED, DRAFT],
        total: 2,
        page: 1,
        pageSize: 50,
      });
    });
    expect(html).toContain('OPS-1226-0001');
    expect(html).toContain('Draft');
    expect(html).toContain('01 Dec 2026');
    expect(html).toContain('Main store');
    expect(html).toContain('Posted');
    expect(html).toContain('New opening stock');
    expect(html).toContain('Export Excel');
    expect(html).toContain('aria-label="Status"');
    expect(html).toContain('All warehouses');
    expect(html).toContain('aria-label="From date"');
  });

  it('hides New and Export without their permissions', () => {
    const html = renderPage(
      '/inventory/opening-stock',
      testSession(['inventory.openingStock.view']),
      routes,
    );
    expect(html).not.toContain('New opening stock');
    expect(html).not.toContain('Export Excel');
  });
});

describe('Opening stock view page', () => {
  const routes: RouteObject[] = [
    { path: '/inventory/opening-stock/:id', element: <OpeningStockViewPage /> },
  ];

  it('shows a posted document with its lines and Cancel only', () => {
    const html = renderPage(
      `/inventory/opening-stock/${POSTED.id}`,
      testSession([...PERMISSIONS]),
      routes,
      withRecord(POSTED),
    );
    expect(html).toContain('OPS-1226-0001');
    expect(html).toContain('MAIN — Main store');
    expect(html).toContain('Counted on 30 Nov');
    expect(html).toContain('ITEM-0001 — Steel rod');
    expect(html).toContain('125.500 KG');
    expect(html).toContain('Cancel document');
    expect(html).not.toContain(`/inventory/opening-stock/${POSTED.id}/edit`);
  });

  it('offers Edit, Delete and Post on a draft', () => {
    const html = renderPage(
      `/inventory/opening-stock/${DRAFT.id}`,
      testSession([...PERMISSIONS]),
      routes,
      withRecord(DRAFT),
    );
    expect(html).toContain('Draft opening stock');
    expect(html).toContain(`href="/inventory/opening-stock/${DRAFT.id}/edit"`);
    expect(html).toContain('Delete');
    expect(html).toContain('Post');
    expect(html).not.toContain('Cancel document');
  });

  it('shows no actions without their permissions', () => {
    const html = renderPage(
      `/inventory/opening-stock/${DRAFT.id}`,
      testSession(['inventory.openingStock.view']),
      routes,
      withRecord(DRAFT),
    );
    expect(html).not.toContain('Delete');
    expect(html).not.toContain(`/inventory/opening-stock/${DRAFT.id}/edit`);
  });
});

describe('Opening stock form page', () => {
  const createRoutes: RouteObject[] = [
    { path: '/inventory/opening-stock/new', element: <OpeningStockCreatePage /> },
  ];

  it('waits for the warehouse list before opening', () => {
    const html = renderPage('/inventory/opening-stock/new', testSession([], true), createRoutes);
    expect(html).toContain('data-slot="skeleton"');
    expect(html).not.toContain('id="warehouseId"');
  });

  it('opens dated today with the only active warehouse chosen and quantity lines', () => {
    const html = renderPage(
      '/inventory/opening-stock/new',
      testSession([], true),
      createRoutes,
      withOneWarehouse,
    );
    expect(html).toContain('New opening stock');
    for (const id of ['documentDate', 'warehouseId', 'notes', 'lines[0].itemId', 'lines[0].qty']) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).not.toContain('id="lines[0].direction"');
    expect(html).not.toContain('id="lines[0].rate"');
    expect(html).toContain(`value="${todayIso()}"`);
    expect(html).toContain('MAIN — Main store');
  });

  it('refuses to edit a posted document and opens a draft with its values', () => {
    const editRoutes: RouteObject[] = [
      { path: '/inventory/opening-stock/:id/edit', element: <OpeningStockEditPage /> },
    ];
    const posted = renderPage(
      `/inventory/opening-stock/${POSTED.id}/edit`,
      testSession([], true),
      editRoutes,
      withRecord(POSTED),
    );
    expect(posted).toContain('can&#x27;t be edited');

    const draft = renderPage(
      `/inventory/opening-stock/${DRAFT.id}/edit`,
      testSession([], true),
      editRoutes,
      withRecord(DRAFT),
    );
    expect(draft).toContain('Edit draft opening stock');
    expect(draft).toContain('value="125.500"');
  });
});

describe('opening stock form values', () => {
  it('starts with today, the only warehouse (if any) and one empty line', () => {
    expect(emptyOpeningStockValues('2026-12-09', null)).toEqual({
      documentDate: '2026-12-09',
      warehouseId: '',
      notes: '',
      lines: [{ itemId: '', binId: '', qty: '' }],
    });
    expect(emptyOpeningStockValues('2026-12-09', WAREHOUSE.id).warehouseId).toBe(WAREHOUSE.id);
  });

  it('round-trips a draft into the API input', () => {
    expect(toOpeningStockInput(toOpeningStockFormValues(DRAFT))).toEqual({
      documentDate: '2026-12-01',
      warehouseId: WAREHOUSE.id,
      notes: 'Counted on 30 Nov',
      lines: [{ itemId: ROD.id, binId: null, qty: '125.500' }],
    });
    expect(toOpeningStockFormValues({ ...DRAFT, notes: null }).notes).toBe('');
  });
});

describe('opening stock lines after a refused post', () => {
  it("shows the server's message under the line it is about", () => {
    const message = 'ITEM-0001 already has opening stock in Main store (OPS-1126-0003).';
    const html = renderPage('/', testSession([], true), [
      {
        path: '/',
        element: <StockDocumentLines lines={POSTED.lines} lineErrors={{ 0: message }} />,
      },
    ]);
    expect(html).toContain('ITEM-0001 — Steel rod');
    expect(html).toContain('role="alert"');
    expect(html).toContain('(OPS-1126-0003)');
  });
});
