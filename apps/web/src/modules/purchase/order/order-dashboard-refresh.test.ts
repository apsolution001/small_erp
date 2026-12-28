/** Saving a purchase order may post it (posting not required), so the dashboard's figures refresh. */
import { QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { serveApi } from '@/components/document/client-render-test-utils';
import { callHook, isStale } from '@/core/api/hook-test-utils';
import { dashboardKeys } from '@/modules/dashboard/dashboard.api';
import { BOX_ORDER } from '../purchase-unit-test-data';
import { toPurchaseOrderFormValues, toPurchaseOrderInput } from './order-form';
import { purchaseOrderApi } from './order.api';

const WIDGET_KEY = dashboardKeys.widget('low-stock-count');
const input = toPurchaseOrderInput(toPurchaseOrderFormValues(BOX_ORDER));
const writes: Record<string, (client: QueryClient) => Promise<unknown>> = {
  created: (client) => callHook(client, () => purchaseOrderApi.useCreate()).mutateAsync(input),
  edited: (client) =>
    callHook(client, () => purchaseOrderApi.useUpdate(BOX_ORDER.id)).mutateAsync(input),
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('after a purchase order is saved', () => {
  it.each(Object.keys(writes))('%s: the dashboard figures refresh', async (name) => {
    serveApi({
      'POST /purchase/orders': () => BOX_ORDER,
      [`PATCH /purchase/orders/${BOX_ORDER.id}`]: () => BOX_ORDER,
    });
    const client = new QueryClient();
    client.setQueryData(WIDGET_KEY, {});
    await writes[name]?.(client);
    expect(isStale(client, WIDGET_KEY)).toBe(true);
  });
});
