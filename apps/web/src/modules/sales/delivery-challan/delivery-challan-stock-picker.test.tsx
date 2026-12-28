/**
 * The item dropdown of a delivery challan offers only what its warehouse has in stock. The real
 * dropdowns and lines editor, on a fake API (`picker-test-utils.tsx`).
 */
import type { DeliveryChallan } from '@erp/shared';
import type { RouteObject } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { callsTo, unmountPages } from '@/components/document/client-render-test-utils';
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
import { CONFIRMED_ORDER, CUSTOMER, IN_KG } from '../sales-test-data';
import { deliveryChallanApi } from './delivery-challan.api';
import { DeliveryChallanCreatePage, DeliveryChallanEditPage } from './DeliveryChallanFormPage';

vi.mock('@/components/ui/popover', async () =>
  (await import('@/components/document/picker-test-utils')).popoverMock(),
);
vi.mock('@/components/ui/command', async () =>
  (await import('@/components/document/picker-test-utils')).commandMock(),
);

const ITEM = 'lines[0].itemId';
const NEW_URL = '/sales/delivery-challans/new';
const routes: RouteObject[] = [
  { path: NEW_URL, element: <DeliveryChallanCreatePage /> },
  { path: '/sales/delivery-challans/:id/edit', element: <DeliveryChallanEditPage /> },
];

afterEach(() => {
  unmountPages();
  vi.unstubAllGlobals();
});

async function openNew(stock: Stock) {
  const calls = serveStock(stock);
  const page = await openForm(NEW_URL, routes);
  return { calls, page, item: picker(page, ITEM), warehouse: picker(page, 'warehouseId') };
}

describe('the item dropdown', () => {
  it('offers items with stock anywhere while no warehouse is chosen', async () => {
    const { calls, item } = await openNew({ [MAIN.id]: [ROD], [YARD.id]: [BOLT] });
    await item.open();
    await vi.waitFor(() => {
      expect(item.offered()).toEqual([label(ROD), label(BOLT)]);
    });
    expect(lastItemQuery(calls)).toEqual({ inStock: 'true' });
  });

  it("offers items with stock in the challan's warehouse, also while searching", async () => {
    const { calls, item, warehouse } = await openNew({ [MAIN.id]: [ROD], [YARD.id]: [BOLT] });
    await warehouse.choose(label(YARD));
    await item.open();
    await vi.waitFor(() => {
      expect(item.offered()).toEqual([label(BOLT)]);
    });
    expect(lastItemQuery(calls)).toEqual({ inStock: 'true', warehouseId: YARD.id });

    item.search('bo');
    await vi.waitFor(() => {
      expect(lastItemQuery(calls)).toEqual({ inStock: 'true', warehouseId: YARD.id, q: 'bo' });
    });
  });

  it('says that nothing is in stock, in this warehouse or anywhere', async () => {
    const { item, warehouse } = await openNew({});
    await item.open();
    await vi.waitFor(() => {
      expect(item.emptyText()).toBe('No item with stock.');
    });
    await item.close();
    await warehouse.choose(label(MAIN));
    await item.open();
    await vi.waitFor(() => {
      expect(item.emptyText()).toBe('No item with stock in this warehouse.');
    });
  });
});

describe('after another warehouse is chosen', () => {
  it('keeps the chosen item with its name; the old items are not offered while loading', async () => {
    const yard = held<(typeof ROD)[]>();
    const stock = { [MAIN.id]: [ROD, BOLT], [YARD.id]: yard.promise };
    const { calls, item, warehouse } = await openNew(stock);
    await warehouse.choose(label(MAIN));
    await item.choose(label(ROD));

    await warehouse.choose(label(YARD));
    expect(item.shown()).toBe(label(ROD));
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

  it('offers nothing while loading when no item was chosen', async () => {
    const yard = held<(typeof ROD)[]>();
    const { item, warehouse } = await openNew({
      [MAIN.id]: [ROD, BOLT],
      [YARD.id]: yard.promise,
    });
    await warehouse.choose(label(MAIN));
    await item.open();
    await vi.waitFor(() => {
      expect(item.offered()).toEqual([label(ROD), label(BOLT)]);
    });
    await item.close();

    await warehouse.choose(label(YARD));
    await item.open();
    expect(item.offered()).toEqual([]);
    expect(item.emptyText()).toBe('Searching…');

    yard.answer([PIPE]);
    await vi.waitFor(() => {
      expect(item.offered()).toEqual([label(PIPE)]);
    });
  });
});

describe('when stock moved', () => {
  it('asks again: at once while open, else on the next opening', async () => {
    const stock: Stock = { [MAIN.id]: [ROD] };
    const { calls, page, item, warehouse } = await openNew(stock);
    await warehouse.choose(label(MAIN));
    await item.open();
    await vi.waitFor(() => {
      expect(item.offered()).toEqual([label(ROD)]);
    });

    stock[MAIN.id] = [BOLT];
    await page.client.invalidateQueries({ queryKey: ['inventory'] });
    await vi.waitFor(() => {
      expect(item.offered()).toEqual([label(BOLT)]);
    });
    await item.close();

    // Nothing moved: the remembered list is used.
    const asked = callsTo(calls, ITEM_OPTIONS).length;
    await item.open();
    expect(item.offered()).toEqual([label(BOLT)]);
    await item.close();
    expect(callsTo(calls, ITEM_OPTIONS)).toHaveLength(asked);

    stock[MAIN.id] = [PIPE];
    await page.client.invalidateQueries({ queryKey: ['inventory'] });
    await item.open();
    await vi.waitFor(() => {
      expect(item.offered()).toEqual([label(PIPE)]);
    });
  });
});

describe('lines from a sales order', () => {
  const ORDER_LINE = CONFIRMED_ORDER.lines[0];
  if (ORDER_LINE === undefined) throw new Error('The test order has no line.');
  const DRAFT: DeliveryChallan = {
    id: '8b9c0d1e-2f3a-4b4c-9d5e-6f7a8b9c0d1e',
    number: null,
    documentDate: '2026-12-09',
    notes: null,
    createdAt: '2026-12-09T10:00:00.000Z',
    updatedAt: '2026-12-09T10:00:00.000Z',
    postedAt: null,
    cancelledAt: null,
    status: 'DRAFT',
    customer: CUSTOMER,
    salesOrder: { id: CONFIRMED_ORDER.id, number: 'SOR-1226-0003' },
    warehouse: { id: MAIN.id, code: 'MAIN', name: MAIN.name },
    vehicleNo: null,
    transporter: null,
    lines: [
      {
        id: '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d',
        lineNo: 1,
        item: ORDER_LINE.item,
        bin: null,
        qty: '4.000',
        enteredQty: '4.000',
        ...IN_KG,
        returnedQty: '0.000',
        salesOrderLineId: ORDER_LINE.id,
      },
    ],
  };

  it('keep their item as text and quantity, without stock and in another warehouse', async () => {
    const calls = serveStock(
      {},
      {
        [`GET /sales/orders/${CONFIRMED_ORDER.id}/pending`]: () => ({
          salesOrder: CONFIRMED_ORDER,
          lines: [{ ...ORDER_LINE, salesOrderLineId: ORDER_LINE.id }],
        }),
      },
    );
    const page = await openForm(`/sales/delivery-challans/${DRAFT.id}/edit`, routes, (client) => {
      client.setQueryData(deliveryChallanApi.keys.detail(DRAFT.id), DRAFT);
    });
    const itemText = () =>
      page.elements('span').find((element) => element.getAttribute('id') === ITEM)?.textContent;
    const quantity = () =>
      page.elements('input').find((element) => element.getAttribute('id') === 'lines[0].qty')
        ?.value;
    const buttons = () => page.elements('button').map((button) => button.getAttribute('id'));

    expect(itemText()).toBe(label(ROD));
    const typed = quantity();
    expect(Number(typed)).toBe(4);
    await picker(page, 'warehouseId').choose(label(YARD));
    expect(itemText()).toBe(label(ROD));
    expect(quantity()).toBe(typed);
    expect(buttons()).not.toContain(ITEM);
    expect(callsTo(calls, ITEM_OPTIONS)).toEqual([]);
  });
});
