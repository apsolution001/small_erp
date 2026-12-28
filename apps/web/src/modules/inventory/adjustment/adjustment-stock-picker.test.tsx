/**
 * The item dropdown of a stock adjustment line: only items in stock on a line that removes, every
 * item on a line that adds or has no direction yet. The real dropdowns and lines editor, on a fake
 * API (`picker-test-utils.tsx`).
 */
import { STOCK_DIRECTIONS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { unmountPages } from '@/components/document/client-render-test-utils';
import {
  BOLT,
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
import { StockAdjustmentCreatePage } from './StockAdjustmentFormPage';

vi.mock('@/components/ui/popover', async () =>
  (await import('@/components/document/picker-test-utils')).popoverMock(),
);
vi.mock('@/components/ui/command', async () =>
  (await import('@/components/document/picker-test-utils')).commandMock(),
);

const NEW_URL = '/inventory/adjustments/new';
const routes: RouteObject[] = [{ path: NEW_URL, element: <StockAdjustmentCreatePage /> }];
const EVERY_ITEM = [label(ROD), label(BOLT), label(PIPE)];

afterEach(() => {
  unmountPages();
  vi.unstubAllGlobals();
});

async function openNew() {
  const calls = serveStock({ [MAIN.id]: [ROD], [YARD.id]: [BOLT] });
  const page = await openForm(NEW_URL, routes);
  const item = picker(page, 'lines[0].itemId');
  /** Opens the item list, checks what it offers and closes it. */
  const expectOffered = async (expected: string[]) => {
    await item.open();
    await vi.waitFor(() => {
      expect(item.offered()).toEqual(expected);
    });
    await item.close();
  };
  return {
    calls,
    item,
    expectOffered,
    warehouse: picker(page, 'warehouseId'),
    direction: picker(page, 'lines[0].direction'),
  };
}

describe('the item dropdown of an adjustment line', () => {
  it('offers every item before a direction is chosen and on a line that adds', async () => {
    const { calls, warehouse, direction, expectOffered } = await openNew();
    await warehouse.choose(label(MAIN));
    await expectOffered(EVERY_ITEM);
    expect(lastItemQuery(calls)).toEqual({});

    await direction.choose(STOCK_DIRECTIONS.IN);
    await expectOffered(EVERY_ITEM);
    expect(lastItemQuery(calls)).toEqual({});
  });

  it("offers only the warehouse's stock on a line that removes", async () => {
    const { calls, warehouse, direction, expectOffered } = await openNew();
    await direction.choose(STOCK_DIRECTIONS.OUT);
    await expectOffered([label(ROD), label(BOLT)]);
    expect(lastItemQuery(calls)).toEqual({ inStock: 'true' });

    await warehouse.choose(label(YARD));
    await expectOffered([label(BOLT)]);
    expect(lastItemQuery(calls)).toEqual({ inStock: 'true', warehouseId: YARD.id });
  });

  it('keeps the chosen item when the line turns from adding to removing', async () => {
    const { calls, item, warehouse, direction, expectOffered } = await openNew();
    await warehouse.choose(label(MAIN));
    await direction.choose(STOCK_DIRECTIONS.IN);
    await item.choose(label(PIPE));
    await direction.choose(STOCK_DIRECTIONS.OUT);
    expect(item.shown()).toBe(label(PIPE));
    await expectOffered([label(ROD), label(PIPE)]);
    expect(lastItemQuery(calls)).toEqual({
      inStock: 'true',
      warehouseId: MAIN.id,
      include: PIPE.id,
    });
    expect(item.shown()).toBe(label(PIPE));
  });
});
