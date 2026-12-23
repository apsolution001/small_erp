/** Stock on Hand page without a browser (rendered to HTML, cache pre-filled) and its row ids. */
import type { z } from 'zod';
import type { stockOnHandResponseSchema } from '@erp/shared';
import type { RouteObject } from 'react-router';
import { describe, expect, it } from 'vitest';
import { defaultListState } from '@/components/data-table/list-state';
import { toDocumentListQuery } from '@/components/document/document-list';
import { renderPage, testSession } from '@/components/document/document-screen-test-utils';
import { stockOnHandApi, withRowIds } from './stock-on-hand.api';
import { StockOnHandPage } from './StockOnHandPage';

const MAIN = { id: '6c7d8e9f-0a1b-4c2d-9e3f-4a5b6c7d8e9f', code: 'MAIN', name: 'Main store' };
const YARD = { id: '7d8e9f0a-1b2c-4d3e-8f4a-5b6c7d8e9f0a', code: 'YARD', name: 'Yard' };
const BOLT = {
  id: '5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a8b',
  code: 'ITEM-0002',
  name: 'Bolt',
  uomCode: 'NOS',
  uomDecimals: 0,
};

const ANSWER: z.infer<typeof stockOnHandResponseSchema> = {
  items: [
    {
      item: BOLT,
      warehouse: MAIN,
      bin: null,
      qty: '40.000',
      reorderLevel: '100.000',
      maxStockLevel: '0.000',
      belowReorder: true,
      aboveMaximum: false,
    },
    {
      item: BOLT,
      warehouse: YARD,
      bin: null,
      qty: '15.000',
      reorderLevel: '100.000',
      maxStockLevel: '0.000',
      belowReorder: true,
      aboveMaximum: false,
    },
  ],
  total: 2,
  page: 1,
  pageSize: 50,
};

const routes: RouteObject[] = [{ path: '/inventory/stock-on-hand', element: <StockOnHandPage /> }];

describe('Stock on hand page', () => {
  it('shows item, warehouse, quantity, reorder level and the below-reorder badge', () => {
    const html = renderPage(
      '/inventory/stock-on-hand',
      testSession(['inventory.stockOnHand.view']),
      routes,
      (client) => {
        client.setQueryData(
          stockOnHandApi.keys.page(toDocumentListQuery(defaultListState())),
          ANSWER,
        );
      },
    );
    expect(html).toContain('ITEM-0002 — Bolt');
    expect(html).toContain('Main store');
    expect(html).toContain('Yard');
    expect(html).toContain('40 NOS');
    expect(html).toContain('100 NOS');
    expect(html).toContain('Below reorder');
    expect(html).toContain('aria-label="Item type"');
    expect(html).toContain('Below reorder only');
    expect(html).toContain('All warehouses');
    expect(html).not.toContain('Export Excel');
  });

  it('reads the item type and below-reorder filters from the URL', () => {
    const state = { ...defaultListState(), filters: { itemType: 'RM', belowReorder: 'true' } };
    const html = renderPage(
      '/inventory/stock-on-hand?itemType=RM&belowReorder=true',
      testSession([], true),
      routes,
      (client) => {
        client.setQueryData(stockOnHandApi.keys.page(toDocumentListQuery(state)), ANSWER);
      },
    );
    expect(html).toContain('ITEM-0002 — Bolt');
    expect(html).toContain('data-state="checked"');
    expect(html).toContain('Export Excel');
  });
});

describe('stock on hand rows', () => {
  it('gets one id per item, warehouse and bin (none here)', () => {
    const ids = withRowIds(ANSWER).items.map((row) => row.id);
    expect(ids).toEqual([`${BOLT.id}:${MAIN.id}:`, `${BOLT.id}:${YARD.id}:`]);
  });
});
