/** Low Stock page and menu badge count without a browser (rendered to HTML, cache pre-filled). */
import type { z } from 'zod';
import type { lowStockResponseSchema } from '@erp/shared';
import type { QueryClient } from '@tanstack/react-query';
import type { RouteObject } from 'react-router';
import { describe, expect, it } from 'vitest';
import { defaultListState } from '@/components/data-table/list-state';
import { toDocumentListQuery } from '@/components/document/document-list';
import {
  pageText,
  renderPage,
  testSession,
} from '@/components/document/document-screen-test-utils';
import { lowStockApi, lowStockCountKey, withRowIds } from './low-stock.api';
import { LowStockPage } from './LowStockPage';
import { useLowStockCount } from './use-low-stock-count';

const ROD = {
  id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f',
  code: 'ITEM-0001',
  name: 'Steel rod',
  uomCode: 'KG',
  uomDecimals: 3,
};

const ANSWER: z.infer<typeof lowStockResponseSchema> = {
  items: [
    {
      item: ROD,
      totalQty: '12.500',
      reorderLevel: '50.000',
      shortage: '37.500',
      defaultSupplier: null,
      minOrderQty: '0.000',
      leadTimeDays: 0,
    },
  ],
  total: 1,
  page: 1,
  pageSize: 50,
};

describe('Low stock page', () => {
  const routes: RouteObject[] = [{ path: '/inventory/low-stock', element: <LowStockPage /> }];

  it('shows item, total stock, reorder level and shortage', () => {
    const html = renderPage(
      '/inventory/low-stock',
      testSession(['inventory.lowStock.view', 'inventory.lowStock.export']),
      routes,
      (client) => {
        client.setQueryData(lowStockApi.keys.page(toDocumentListQuery(defaultListState())), ANSWER);
      },
    );
    expect(html).toContain('ITEM-0001 — Steel rod');
    expect(html).toContain('12.500 KG');
    expect(html).toContain('50.000 KG');
    expect(html).toContain('37.500 KG');
    expect(html).toContain('Export Excel');
    expect(html).not.toContain('aria-label="Status"');
  });

  it('shows the usual supplier and the minimum order, a dash for none', () => {
    const [row] = ANSWER.items;
    if (row === undefined) throw new Error('The answer has no row.');
    const supplier = {
      id: '5b6c7d8e-9f0a-4b1c-8d2e-3f4a5b6c7d8e',
      code: 'SUP-0001',
      name: 'Steel Traders',
    };
    const show = (item: typeof row) =>
      pageText(
        renderPage(
          '/inventory/low-stock',
          testSession(['inventory.lowStock.view']),
          routes,
          (client) => {
            client.setQueryData(lowStockApi.keys.page(toDocumentListQuery(defaultListState())), {
              ...ANSWER,
              items: [item],
            });
          },
        ),
      );
    const filled = show({
      ...row,
      defaultSupplier: supplier,
      minOrderQty: '25.000',
      leadTimeDays: 7,
    });
    expect(filled).toContain('Default supplier Delivery days Minimum order');
    expect(filled).toContain('37.500 KG SUP-0001 — Steel Traders 7 25.000 KG');
    expect(show(row)).toContain('37.500 KG — — —');
  });

  it('gives each row the item id', () => {
    expect(withRowIds(ANSWER).items[0]?.id).toBe(ROD.id);
  });
});

function CountProbe() {
  const count = useLowStockCount();
  return <output>{count === undefined ? 'none' : `count ${String(count)}`}</output>;
}

describe('useLowStockCount', () => {
  const routes: RouteObject[] = [{ path: '/', element: <CountProbe /> }];
  const withCount = (client: QueryClient) => {
    client.setQueryData(lowStockCountKey, { count: 4 });
  };

  it('gives the count with inventory.lowStock.view', () => {
    const html = renderPage('/', testSession(['inventory.lowStock.view']), routes, withCount);
    expect(html).toContain('count 4');
  });

  it('gives nothing without it, even when a count is cached', () => {
    const html = renderPage('/', testSession([]), routes, withCount);
    expect(html).toContain('none');
  });

  it('keeps its key under the inventory prefix that stock postings refresh', () => {
    expect(lowStockCountKey.slice(0, 1)).toEqual(['inventory']);
  });
});
