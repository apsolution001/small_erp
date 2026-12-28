/**
 * The item dropdown of a stock transfer offers only what the FROM warehouse has in stock. The real
 * dropdowns and lines editor, on a fake API (`picker-test-utils.tsx`).
 */
import type { Option, StockTransfer } from '@erp/shared';
import type { RouteObject } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { unmountPages } from '@/components/document/client-render-test-utils';
import {
  BOLT,
  held,
  label,
  lastItemQuery,
  MAIN,
  openForm,
  picker,
  PIPE,
  ROD,
  serveStock,
  YARD,
} from '@/components/document/picker-test-utils';
import { stockTransferApi } from './stock-transfer.api';
import { StockTransferCreatePage, StockTransferEditPage } from './StockTransferFormPage';

vi.mock('@/components/ui/popover', async () =>
  (await import('@/components/document/picker-test-utils')).popoverMock(),
);
vi.mock('@/components/ui/command', async () =>
  (await import('@/components/document/picker-test-utils')).commandMock(),
);

const ITEM = 'lines[0].itemId';
const NEW_URL = '/inventory/stock-transfers/new';
const routes: RouteObject[] = [
  { path: NEW_URL, element: <StockTransferCreatePage /> },
  { path: '/inventory/stock-transfers/:id/edit', element: <StockTransferEditPage /> },
];
const DRAFT: StockTransfer = {
  id: '8b9c0d1e-2f3a-4b4c-9d5e-6f7a8b9c0d1e',
  number: null,
  documentDate: '2026-12-05',
  notes: null,
  createdAt: '2026-12-05T10:00:00.000Z',
  updatedAt: '2026-12-05T10:00:00.000Z',
  postedAt: null,
  cancelledAt: null,
  status: 'DRAFT',
  fromWarehouse: { id: MAIN.id, code: 'MAIN', name: MAIN.name },
  toWarehouse: { id: YARD.id, code: 'YARD', name: YARD.name },
  lines: [
    {
      id: '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d',
      lineNo: 1,
      item: { id: ROD.id, code: 'ITEM-0001', name: ROD.name, uomCode: 'KG', uomDecimals: 3 },
      fromBin: null,
      toBin: null,
      qty: '2.500',
    },
  ],
};

afterEach(() => {
  unmountPages();
  vi.unstubAllGlobals();
});

describe('the item dropdown of a transfer', () => {
  it('follows the FROM warehouse, never the TO warehouse', async () => {
    const calls = serveStock({ [MAIN.id]: [ROD], [YARD.id]: [BOLT] });
    const page = await openForm(NEW_URL, routes);
    const item = picker(page, ITEM);

    await picker(page, 'toWarehouseId').choose(label(YARD));
    await item.open();
    await vi.waitFor(() => {
      expect(item.offered()).toEqual([label(ROD), label(BOLT)]);
    });
    expect(lastItemQuery(calls)).toEqual({ inStock: 'true' });
    await item.close();

    await picker(page, 'fromWarehouseId').choose(label(MAIN));
    await item.open();
    await vi.waitFor(() => {
      expect(item.offered()).toEqual([label(ROD)]);
    });
    expect(lastItemQuery(calls)).toEqual({ inStock: 'true', warehouseId: MAIN.id });
  });

  it("keeps a saved draft's item and its name when the FROM warehouse changes", async () => {
    const yard = held<Option[]>();
    const calls = serveStock({ [MAIN.id]: [ROD, BOLT], [YARD.id]: yard.promise });
    const page = await openForm(`/inventory/stock-transfers/${DRAFT.id}/edit`, routes, (client) => {
      client.setQueryData(stockTransferApi.keys.detail(DRAFT.id), DRAFT);
    });
    const item = picker(page, ITEM);
    await vi.waitFor(() => {
      expect(item.shown()).toBe(label(ROD));
    });
    // The draft has the name: nothing is requested before the list is opened.
    expect(lastItemQuery(calls)).toBeUndefined();
    await item.open();
    await vi.waitFor(() => {
      expect(item.offered()).toEqual([label(ROD), label(BOLT)]);
    });
    expect(lastItemQuery(calls)).toEqual({
      inStock: 'true',
      warehouseId: MAIN.id,
      include: ROD.id,
    });
    await item.close();

    await picker(page, 'fromWarehouseId').choose(label(YARD));
    expect(item.shown()).toBe(label(ROD));
    // The new warehouse's list is still on its way.
    await item.open();
    await vi.waitFor(() => {
      expect(lastItemQuery(calls)).toEqual({
        inStock: 'true',
        warehouseId: YARD.id,
        include: ROD.id,
      });
    });
    expect(item.shown()).toBe(label(ROD));
    expect(item.offered()).toEqual([label(ROD)]);

    yard.answer([PIPE]);
    await vi.waitFor(() => {
      expect(item.offered()).toEqual([label(ROD), label(PIPE)]);
    });
    expect(item.shown()).toBe(label(ROD));
  });
});
