/**
 * The item dropdowns of a production entry: raw material only from the stock of the LINE's own
 * warehouse; finished goods and scrap are put into stock, so any item of their type. The real
 * dropdowns and lines editor, on a fake API (`picker-test-utils.tsx`).
 *
 * Also the line's warehouse, prefilled with the item's default one (`useLineWarehousePrefill`): for
 * raw material only when that warehouse has stock of it.
 */
import type { DailyProduction, Item, Option, ProductionTemplate } from '@erp/shared';
import type { RouteObject } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  callsTo,
  refusal,
  unmountPages,
  type ApiCall,
  type ApiHandler,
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
  type Stock,
} from '@/components/document/picker-test-utils';
import { PLAIN_ITEM } from '@/modules/masters/item/item-test-data';
import { dailyProductionApi, dailyProductionPaths } from './daily-production.api';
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

describe("the line's warehouse after choosing an item", () => {
  /** Steel rod, kept in the main store. */
  const ROD_ITEM: Item = {
    ...PLAIN_ITEM,
    id: ROD.id,
    defaultWarehouse: { id: MAIN.id, code: MAIN.code ?? '', name: MAIN.name },
  };
  /** The one request that asks whether the main store has the rod: never with `include`. */
  const STOCK_QUERY = { inStock: 'true', warehouseId: MAIN.id, q: ROD_ITEM.code };
  const stockQueries = (calls: ApiCall[]) =>
    itemQueries(calls).filter((query) => query.q !== undefined);
  /** Lets answers that already arrived reach the form, before checking that nothing changed. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

  /** A template with one line per section and no warehouses: a new entry has no scrap line. */
  const templateLine: ProductionTemplate['fgLines'][number] = {
    item: { id: PIPE.id, code: PIPE.code ?? '', name: PIPE.name, uomCode: 'KG', uomDecimals: 3 },
    warehouse: null,
  };
  const TEMPLATE: ProductionTemplate = {
    id: '3a4b5c6d-7e8f-4a9b-8c0d-1e2f3a4b5c6d',
    name: 'Daily pipes',
    fgLines: [templateLine],
    rmLines: [templateLine],
    scrapLines: [templateLine],
  };

  /** Chooses the rod on the first line of a section of a new entry. */
  async function chooseRod(
    section: string,
    stock: Stock,
    itemOptions?: ApiHandler,
    url: string = NEW_URL,
  ) {
    const calls = serveStock(stock, {
      [`GET /masters/items/${ROD.id}`]: () => ROD_ITEM,
      [`GET /production/daily-production/templates/${TEMPLATE.id}`]: () => TEMPLATE,
      ...(itemOptions === undefined ? {} : { [ITEM_OPTIONS]: itemOptions }),
    });
    const page = await openForm(url, routes, undefined, ['masters.item.view']);
    const warehouse = picker(page, `${section}[0].warehouseId`);
    const empty = warehouse.shown();
    expect(empty).not.toBe(label(MAIN));
    await picker(page, `${section}[0].itemId`).choose(label(ROD));
    return { calls, page, warehouse, empty };
  }
  /** The dropdown offers the rod; the stock request (the one with a search text) gets `answer`. */
  const stockAnswer =
    (answer: () => unknown): ApiHandler =>
    ({ query }) =>
      query.q === undefined ? { items: [ROD], truncated: false } : answer();

  it('raw material: filled when that warehouse has stock of it', async () => {
    const { calls, page, warehouse, empty } = await chooseRod('rmLines', { [MAIN.id]: [ROD] });
    await vi.waitFor(() => {
      expect(warehouse.shown()).toBe(label(MAIN));
    });
    expect(stockQueries(calls)).toEqual([STOCK_QUERY]);
    // Only the line of the chosen item.
    expect(picker(page, 'fgLines[0].warehouseId').shown()).toBe(empty);
  });

  it.each<[string, Stock, ApiHandler?]>([
    ['only another warehouse has stock of it', { [MAIN.id]: [BOLT], [YARD.id]: [ROD] }],
    [
      'the stock can not be read',
      {},
      stockAnswer(() => refusal(500, 'internal', 'Something went wrong.')),
    ],
  ])('raw material: left empty when %s', async (_why, stock, itemOptions) => {
    const { calls, warehouse, empty } = await chooseRod('rmLines', stock, itemOptions);
    await vi.waitFor(() => {
      expect(stockQueries(calls)).toEqual([STOCK_QUERY]);
    });
    await settle();
    expect(warehouse.shown()).toBe(empty);
  });

  it('raw material: keeps the warehouse the user picked while the stock was read', async () => {
    const stock = held<unknown>();
    const { calls, warehouse } = await chooseRod(
      'rmLines',
      {},
      stockAnswer(() => stock.promise),
    );
    await vi.waitFor(() => {
      expect(stockQueries(calls)).toEqual([STOCK_QUERY]);
    });
    await warehouse.choose(label(YARD));
    stock.answer({ items: [ROD], truncated: false });
    await settle();
    expect(warehouse.shown()).toBe(label(YARD));
  });

  it.each(['fgLines', 'scrapLines'])('%s: filled without asking for stock', async (section) => {
    const { calls, warehouse } = await chooseRod(
      section,
      {},
      undefined,
      dailyProductionPaths.fromTemplate(TEMPLATE.id),
    );
    await vi.waitFor(() => {
      expect(warehouse.shown()).toBe(label(MAIN));
    });
    expect(itemQueries(calls).filter((query) => query.inStock !== undefined)).toEqual([]);
  });
});
