/**
 * Low stock follows an item's reorder level and active state: every write on items (form,
 * (de)activate, Excel import) makes the Low Stock report, its menu count and the dashboard's
 * figures be asked for again, but never the user's dashboard layout.
 */
import { QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { serveApi } from '@/components/document/client-render-test-utils';
import { callHook, isStale } from '@/core/api/hook-test-utils';
import { useCommitImport } from '@/core/excel-import/excel-import.api';
import { dashboardKeys } from '@/modules/dashboard/dashboard.api';
import { lowStockApi, lowStockCountKey } from '@/modules/inventory/low-stock/low-stock.api';
import { itemApi } from './item.api';
import { toItemFormValues, toItemInput } from './item-form-values';
import { PLAIN_ITEM } from './item-test-data';

const ITEM_PATH = `/masters/items/${PLAIN_ITEM.id}`;
const REPORT_KEY = lowStockApi.keys.page({});
const WIDGET_KEY = dashboardKeys.widget('low-stock-count');

const input = toItemInput(toItemFormValues(PLAIN_ITEM));
const writes: Record<string, (client: QueryClient) => Promise<unknown>> = {
  created: (client) => callHook(client, () => itemApi.useCreate()).mutateAsync(input),
  edited: (client) => callHook(client, () => itemApi.useUpdate(PLAIN_ITEM.id)).mutateAsync(input),
  deactivated: (client) =>
    callHook(client, () => itemApi.useSetActive(PLAIN_ITEM.id)).mutateAsync(false),
  activated: (client) =>
    callHook(client, () => itemApi.useSetActive(PLAIN_ITEM.id)).mutateAsync(true),
  imported: (client) =>
    callHook(client, () => useCommitImport('item', itemApi.keys.all)).mutateAsync(
      new File(['x'], 'items.xlsx'),
    ),
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('after an item is written', () => {
  it.each(Object.keys(writes))('%s: low stock and the dashboard figures refresh', async (name) => {
    serveApi({
      'POST /masters/items': () => PLAIN_ITEM,
      [`PATCH ${ITEM_PATH}`]: () => PLAIN_ITEM,
      [`POST ${ITEM_PATH}/activate`]: () => PLAIN_ITEM,
      [`POST ${ITEM_PATH}/deactivate`]: () => PLAIN_ITEM,
      'POST /imports/items': () => ({ target: 'item', imported: 1, documents: [] }),
    });
    const client = new QueryClient();
    for (const key of [REPORT_KEY, lowStockCountKey, WIDGET_KEY, dashboardKeys.layout]) {
      client.setQueryData(key, {});
    }
    await writes[name]?.(client);
    expect(isStale(client, REPORT_KEY)).toBe(true);
    expect(isStale(client, lowStockCountKey)).toBe(true);
    expect(isStale(client, WIDGET_KEY)).toBe(true);
    expect(isStale(client, dashboardKeys.layout)).toBe(false);
  });
});
