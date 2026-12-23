/**
 * Stock transfer screens without a browser (pages rendered to HTML, cache pre-filled), the form
 * value mapping and the stock ledger link to a transfer.
 */
import type { StockTransfer } from '@erp/shared';
import type { QueryClient } from '@tanstack/react-query';
import type { RouteObject } from 'react-router';
import { describe, expect, it } from 'vitest';
import { defaultListState } from '@/components/data-table/list-state';
import { toDocumentListQuery } from '@/components/document/document-list';
import { renderPage, testSession } from '@/components/document/document-screen-test-utils';
import { ledgerDocumentPage } from '../stock-ledger/ledger-documents';
import { stockTransferApi } from './stock-transfer.api';
import {
  emptyStockTransferValues,
  toStockTransferFormValues,
  toStockTransferInput,
} from './stock-transfer-form';
import { StockTransferCreatePage, StockTransferEditPage } from './StockTransferFormPage';
import { StockTransferListPage } from './StockTransferListPage';
import { StockTransferViewPage } from './StockTransferViewPage';

const MAIN = { id: '6c7d8e9f-0a1b-4c2d-9e3f-4a5b6c7d8e9f', code: 'MAIN', name: 'Main store' };
const YARD = { id: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', code: 'YARD', name: 'Back yard' };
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

const POSTED: StockTransfer = {
  id: '4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a',
  number: 'STR-1226-0003',
  documentDate: '2026-12-05',
  notes: 'For the night shift',
  createdAt: '2026-12-05T10:00:00.000Z',
  updatedAt: '2026-12-05T10:00:00.000Z',
  postedAt: '2026-12-05T11:00:00.000Z',
  cancelledAt: null,
  status: 'POSTED',
  fromWarehouse: MAIN,
  toWarehouse: YARD,
  lines: [
    {
      id: '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d',
      lineNo: 1,
      item: ROD,
      fromBin: null,
      toBin: null,
      qty: '2.500',
    },
    {
      id: '9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e2f',
      lineNo: 2,
      item: BOLT,
      fromBin: null,
      toBin: null,
      qty: '10.000',
    },
  ],
};
const DRAFT: StockTransfer = {
  ...POSTED,
  id: '8b9c0d1e-2f3a-4b4c-9d5e-6f7a8b9c0d1e',
  number: null,
  status: 'DRAFT',
  postedAt: null,
  notes: null,
};

const withRecord = (transfer: StockTransfer) => (client: QueryClient) => {
  client.setQueryData(stockTransferApi.keys.detail(transfer.id), transfer);
};

const PERMISSIONS = [
  'inventory.stockTransfer.view',
  'inventory.stockTransfer.edit',
  'inventory.stockTransfer.post',
  'inventory.stockTransfer.cancel',
] as const;

describe('Stock transfer list page', () => {
  const routes: RouteObject[] = [
    { path: '/inventory/stock-transfers', element: <StockTransferListPage /> },
  ];

  it('shows number, date, both warehouses and status', () => {
    const html = renderPage(
      '/inventory/stock-transfers',
      testSession([], true),
      routes,
      (client) => {
        client.setQueryData(stockTransferApi.keys.list(toDocumentListQuery(defaultListState())), {
          items: [POSTED, DRAFT],
          total: 2,
          page: 1,
          pageSize: 50,
        });
      },
    );
    expect(html).toContain('STR-1226-0003');
    expect(html).toContain('05 Dec 2026');
    expect(html).toContain('Main store');
    expect(html).toContain('Back yard');
    expect(html).toContain('Draft');
    expect(html).toContain('New stock transfer');
    expect(html).toContain('Export Excel');
    expect(html).toContain('From: all warehouses');
    expect(html).toContain('To: all warehouses');
    expect(html).toContain('aria-label="Status"');
  });

  it('hides New and Export without their permissions', () => {
    const html = renderPage(
      '/inventory/stock-transfers',
      testSession(['inventory.stockTransfer.view']),
      routes,
    );
    expect(html).not.toContain('New stock transfer');
    expect(html).not.toContain('Export Excel');
  });
});

describe('Stock transfer view page', () => {
  const routes: RouteObject[] = [
    { path: '/inventory/stock-transfers/:id', element: <StockTransferViewPage /> },
  ];

  it('shows FROM → TO and each line in its unit, with Cancel on a posted transfer', () => {
    const html = renderPage(
      `/inventory/stock-transfers/${POSTED.id}`,
      testSession([...PERMISSIONS]),
      routes,
      withRecord(POSTED),
    );
    expect(html).toContain('STR-1226-0003');
    expect(html).toContain('Main store → Back yard');
    expect(html).toContain('MAIN — Main store');
    expect(html).toContain('YARD — Back yard');
    expect(html).toContain('For the night shift');
    expect(html).toContain('2.500 KG');
    expect(html).toContain('10 NOS');
    expect(html).toContain('Cancel document');
    expect(html).not.toContain('Add or remove');
  });

  it('offers Edit, Delete and Post on a draft', () => {
    const html = renderPage(
      `/inventory/stock-transfers/${DRAFT.id}`,
      testSession([...PERMISSIONS]),
      routes,
      withRecord(DRAFT),
    );
    expect(html).toContain('Draft stock transfer');
    expect(html).toContain(`href="/inventory/stock-transfers/${DRAFT.id}/edit"`);
    expect(html).toContain('Post');
    expect(html).not.toContain('Cancel document');
  });

  it('offers no actions with view permission only', () => {
    const html = renderPage(
      `/inventory/stock-transfers/${DRAFT.id}`,
      testSession(['inventory.stockTransfer.view']),
      routes,
      withRecord(DRAFT),
    );
    expect(html).not.toContain(`href="/inventory/stock-transfers/${DRAFT.id}/edit"`);
    expect(html).not.toContain('>Post<');
  });
});

describe('Stock transfer form page', () => {
  it('opens with both warehouses and quantity lines', () => {
    const html = renderPage('/inventory/stock-transfers/new', testSession([], true), [
      { path: '/inventory/stock-transfers/new', element: <StockTransferCreatePage /> },
    ]);
    expect(html).toContain('New stock transfer');
    for (const id of [
      'documentDate',
      'fromWarehouseId',
      'toWarehouseId',
      'notes',
      'lines[0].itemId',
      'lines[0].qty',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('From warehouse');
    expect(html).toContain('To warehouse');
    expect(html).not.toContain('id="lines[0].direction"');
  });

  it('opens a draft with its values and refuses a posted one', () => {
    const editRoutes: RouteObject[] = [
      { path: '/inventory/stock-transfers/:id/edit', element: <StockTransferEditPage /> },
    ];
    const draft = renderPage(
      `/inventory/stock-transfers/${DRAFT.id}/edit`,
      testSession([], true),
      editRoutes,
      withRecord(DRAFT),
    );
    expect(draft).toContain('Edit draft stock transfer');
    expect(draft).toContain('value="2.500"');

    const posted = renderPage(
      `/inventory/stock-transfers/${POSTED.id}/edit`,
      testSession([], true),
      editRoutes,
      withRecord(POSTED),
    );
    expect(posted).toContain('can&#x27;t be edited');
  });
});

describe('stock transfer form values', () => {
  it('starts with no warehouse chosen and one empty line', () => {
    expect(emptyStockTransferValues('2026-12-09')).toEqual({
      documentDate: '2026-12-09',
      fromWarehouseId: '',
      toWarehouseId: '',
      notes: '',
      lines: [{ itemId: '', fromBinId: '', toBinId: '', qty: '' }],
    });
  });

  it('round-trips a draft into the API input', () => {
    expect(toStockTransferInput(toStockTransferFormValues(POSTED))).toEqual({
      documentDate: '2026-12-05',
      fromWarehouseId: MAIN.id,
      toWarehouseId: YARD.id,
      notes: 'For the night shift',
      lines: [
        { itemId: ROD.id, fromBinId: null, toBinId: null, qty: '2.500' },
        { itemId: BOLT.id, fromBinId: null, toBinId: null, qty: '10.000' },
      ],
    });
  });
});

describe('stock ledger link', () => {
  it('opens a transfer from its ledger rows, with the transfer view permission', () => {
    expect(ledgerDocumentPage('stockTransfer', POSTED.id)).toEqual({
      to: `/inventory/stock-transfers/${POSTED.id}`,
      permission: 'inventory.stockTransfer.view',
    });
  });
});
