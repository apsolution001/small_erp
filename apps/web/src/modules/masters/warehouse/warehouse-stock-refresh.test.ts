/** Stock lists count active warehouses only: every write on a warehouse makes them load again. */
import type { Warehouse } from '@erp/shared';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { serveApi } from '@/components/document/client-render-test-utils';
import { callHook, isStale } from '@/core/api/hook-test-utils';
import { inStockItemOptions } from '../item/item.api';
import { warehouseApi } from './warehouse.api';

const MAIN: Warehouse = {
  id: '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b',
  code: 'WH-001',
  name: 'Main store',
  address: null,
  usesBins: false,
  isActive: true,
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
};
const PATH = `/masters/warehouses/${MAIN.id}`;
const input = { code: MAIN.code, name: MAIN.name };
const writes: Record<string, (client: QueryClient) => Promise<unknown>> = {
  created: (client) => callHook(client, () => warehouseApi.useCreate()).mutateAsync(input),
  edited: (client) => callHook(client, () => warehouseApi.useUpdate(MAIN.id)).mutateAsync(input),
  deactivated: (client) =>
    callHook(client, () => warehouseApi.useSetActive(MAIN.id)).mutateAsync(false),
  activated: (client) =>
    callHook(client, () => warehouseApi.useSetActive(MAIN.id)).mutateAsync(true),
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('after a warehouse is written', () => {
  it.each(Object.keys(writes))('%s: the items in stock refresh', async (name) => {
    serveApi({
      'POST /masters/warehouses': () => MAIN,
      [`PATCH ${PATH}`]: () => MAIN,
      [`POST ${PATH}/activate`]: () => MAIN,
      [`POST ${PATH}/deactivate`]: () => MAIN,
    });
    const client = new QueryClient();
    const key = [...inStockItemOptions('').key, {}];
    client.setQueryData(key, { items: [], truncated: false });
    await writes[name]?.(client);
    expect(isStale(client, key)).toBe(true);
  });
});
