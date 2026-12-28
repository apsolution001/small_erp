/**
 * Coming back to the browser tab asks for the stock again (another user may have posted), although
 * the app's default is not to.
 */
import { focusManager } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import {
  callsTo,
  renderClient,
  serveApi,
  unmountPages,
} from '@/components/document/client-render-test-utils';
import { testSession } from '@/components/document/document-screen-test-utils';
import { lowStockApi } from './low-stock/low-stock.api';
import { useLowStockCount } from './low-stock/use-low-stock-count';

function StockProbe() {
  const count = useLowStockCount();
  const report = lowStockApi.useReport({});
  return (
    <output>
      count {count ?? '-'} total {report.data?.total ?? '-'}
    </output>
  );
}

afterEach(() => {
  unmountPages();
  focusManager.setFocused(undefined);
  vi.unstubAllGlobals();
});

it('refreshes the stock report and the low stock count when the tab is focused again', async () => {
  let low = 1;
  const calls = serveApi({
    'GET /inventory/low-stock/count': () => ({ count: low }),
    'GET /inventory/low-stock': () => ({ items: [], total: low, page: 1, pageSize: 50 }),
  });
  const page = renderClient(
    '/',
    testSession(['inventory.lowStock.view']),
    [{ path: '/', element: <StockProbe /> }],
    (client) => {
      client.setDefaultOptions({ queries: { retry: false, refetchOnWindowFocus: false } });
    },
  );
  await vi.waitFor(() => {
    expect(page.text()).toContain('count 1 total 1');
  });

  low = 2;
  focusManager.setFocused(false);
  focusManager.setFocused(true);
  await vi.waitFor(() => {
    expect(page.text()).toContain('count 2 total 2');
  });
  expect(callsTo(calls, 'GET /inventory/low-stock/count')).toHaveLength(2);
  expect(callsTo(calls, 'GET /inventory/low-stock')).toHaveLength(2);
});
