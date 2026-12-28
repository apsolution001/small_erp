/**
 * The item dropdowns of a production entry: raw material only from the stock of the LINE's own
 * warehouse; finished goods and scrap are put into stock, so any item of their type. The real
 * dropdowns and lines editor, on a fake API (`picker-test-utils.tsx`).
 */
import type { DailyProduction, Option } from '@erp/shared';
import type { RouteObject } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  callsTo,
  unmountPages,
  type ApiCall,
} from '@/components/document/client-render-test-utils';
import {
  BOLT,
  held,
  ITEM_OPTIONS,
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
import { dailyProductionApi } from './daily-production.api';
import { DailyProductionCreatePage, DailyProductionEditPage } from './DailyProductionFormPage';

vi.mock('@/components/ui/popover', async () =>
  (await import('@/components/document/picker-test-utils')).popoverMock(),
);
vi.mock('@/components/ui/command', async () =>
  (await import('@/components/document/picker-test-utils')).commandMock(),
);

const NEW_URL = '/production/daily-production/new';
const routes: RouteObject[] = [
  { path: NEW_URL, element: <DailyProductionCreatePage /> },
  { path: '/production/daily-production/:id/edit', element: <DailyProductionEditPage /> },
];

type Line = DailyProduction['rmLines'][number];
const line = (id: string, lineNo: number, item: Option, warehouse: Option): Line => ({
  id,
  lineNo,
  item: { id: item.id, code: item.code ?? '', name: item.name, uomCode: 'KG', uomDecimals: 3 },
  warehouse: { id: warehouse.id, code: warehouse.code ?? '', name: warehouse.name },
  bin: null,
  qty: '5.000',
});
/** Two raw materials from different warehouses, one finished good, one scrap. */
const DRAFT: DailyProduction = {
  id: '2f3a4b5c-6d7e-4f8a-9b0c-1d2e3f4a5b6c',
  number: null,
  documentDate: '2026-12-05',
  shift: null,
  notes: null,
  createdAt: '2026-12-05T10:00:00.000Z',
  updatedAt: '2026-12-05T10:00:00.000Z',
  postedAt: null,
  cancelledAt: null,
  status: 'DRAFT',
  fgLines: [line('8b9c0d1e-2f3a-4b4c-9d5e-6f7a8b9c0d1e', 1, PIPE, MAIN)],
  rmLines: [
    line('9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e2f', 1, ROD, MAIN),
    line('0d1e2f3a-4b5c-4d6e-9f7a-8b9c0d1e2f3a', 2, BOLT, YARD),
  ],
  scrapLines: [line('1e2f3a4b-5c6d-4e7f-8a8b-9c0d1e2f3a4b', 1, PIPE, YARD)],
};

afterEach(() => {
  unmountPages();
  vi.unstubAllGlobals();
});

const openDraft = () =>
  openForm(`/production/daily-production/${DRAFT.id}/edit`, routes, (client) => {
    client.setQueryData(dailyProductionApi.keys.detail(DRAFT.id), DRAFT);
  });
const itemQueries = (calls: ApiCall[]) => callsTo(calls, ITEM_OPTIONS).map((call) => call.query);

describe('raw material', () => {
  it('is offered from the stock anywhere, then from the warehouse of the line', async () => {
    const calls = serveStock({ [MAIN.id]: [ROD], [YARD.id]: [BOLT] });
    const page = await openForm(NEW_URL, routes);
    const item = picker(page, 'rmLines[0].itemId');
    await item.open();
    await vi.waitFor(() => {
      expect(item.offered()).toEqual([label(ROD), label(BOLT)]);
    });
    expect(lastItemQuery(calls)).toEqual({ inStock: 'true', itemType: 'RM' });
    await item.close();

    // The warehouse of the finished goods line says nothing about the raw material.
    await picker(page, 'fgLines[0].warehouseId').choose(label(MAIN));
    await picker(page, 'rmLines[0].warehouseId').choose(label(YARD));
    await item.open();
    await vi.waitFor(() => {
      expect(item.offered()).toEqual([label(BOLT)]);
    });
    expect(lastItemQuery(calls)).toEqual({
      inStock: 'true',
      itemType: 'RM',
      warehouseId: YARD.id,
    });
  });

  it('is asked per line, each with its own warehouse', async () => {
    const calls = serveStock({ [MAIN.id]: [ROD], [YARD.id]: [BOLT] });
    const page = await openDraft();
    await vi.waitFor(() => {
      expect(picker(page, 'rmLines[0].itemId').shown()).toBe(label(ROD));
      expect(picker(page, 'rmLines[1].itemId').shown()).toBe(label(BOLT));
    });
    // The draft has the names: a line asks once its list is opened.
    expect(itemQueries(calls)).toEqual([]);
    for (const id of ['rmLines[0].itemId', 'rmLines[1].itemId']) {
      const item = picker(page, id);
      const chosen = item.shown();
      await item.open();
      await vi.waitFor(() => {
        expect(item.offered()).toEqual([chosen]);
        expect(itemQueries(calls).at(-1)?.include).toBe(chosen === label(ROD) ? ROD.id : BOLT.id);
      });
      await item.close();
    }
    const inStock = itemQueries(calls).filter((query) => query.inStock !== undefined);
    expect(inStock).toEqual([
      { inStock: 'true', itemType: 'RM', warehouseId: MAIN.id, include: ROD.id },
      { inStock: 'true', itemType: 'RM', warehouseId: YARD.id, include: BOLT.id },
    ]);
  });

  it("changing one line's warehouse keeps its item and leaves the other line alone", async () => {
    const yard = held<Option[]>();
    const stock: Record<string, Option[] | Promise<Option[]>> = {
      [MAIN.id]: [ROD, PIPE],
      [YARD.id]: [BOLT],
    };
    const calls = serveStock(stock);
    const page = await openDraft();
    const first = picker(page, 'rmLines[0].itemId');
    const second = picker(page, 'rmLines[1].itemId');
    await vi.waitFor(() => {
      expect(first.shown()).toBe(label(ROD));
      expect(second.shown()).toBe(label(BOLT));
    });
    const asked = callsTo(calls, ITEM_OPTIONS).length;

    stock[YARD.id] = yard.promise;
    await picker(page, 'rmLines[0].warehouseId').choose(label(YARD));
    await first.open();
    await vi.waitFor(() => {
      expect(itemQueries(calls).slice(asked)).toEqual([
        { inStock: 'true', itemType: 'RM', warehouseId: YARD.id, include: ROD.id },
      ]);
    });
    expect(first.shown()).toBe(label(ROD));
    expect(first.offered()).toEqual([label(ROD)]);
    expect(second.shown()).toBe(label(BOLT));

    yard.answer([BOLT]);
    await vi.waitFor(() => {
      expect(first.offered()).toEqual([label(ROD), label(BOLT)]);
    });
  });
});

describe('finished goods and scrap', () => {
  it.each([
    ['fgLines', 'FG'],
    ['scrapLines', 'SCRAP'],
  ])('%s: every item of its type, in stock or not', async (section, itemType) => {
    const calls = serveStock({});
    const page = await openDraft();
    const item = picker(page, `${section}[0].itemId`);
    await item.open();
    await vi.waitFor(() => {
      expect(item.offered()).toEqual([label(ROD), label(BOLT), label(PIPE)]);
    });
    expect(itemQueries(calls).filter((query) => query.itemType === itemType)).toEqual([
      { itemType, include: PIPE.id },
    ]);
  });
});
