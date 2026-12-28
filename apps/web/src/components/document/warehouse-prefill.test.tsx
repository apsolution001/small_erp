/**
 * The chosen item's default warehouse on a new stock document (`useDefaultWarehousePrefill`): fills
 * an empty warehouse, never replaces one, and stays out of the way when the warehouse is inactive,
 * the item can't be read, or a saved draft is edited. On a document that takes stock out, only a
 * warehouse with stock of the item is filled in. Then the four forms that use it.
 *
 * The lines editor and the dropdowns need a real browser; the tests call what the form gave them.
 */
import type { Item, PermissionKey } from '@erp/shared';
import type { ReactNode } from 'react';
import type { RouteObject } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as FormElementModule from '@/core/forms/FormElement';
import { useAppForm } from '@/core/forms/app-form';
import { StockAdjustmentCreatePage } from '@/modules/inventory/adjustment/StockAdjustmentFormPage';
import { OpeningStockCreatePage } from '@/modules/inventory/opening-stock/OpeningStockFormPage';
import { FULL_ITEM, PLAIN_ITEM } from '@/modules/masters/item/item-test-data';
import { GoodsReceiptCreatePage } from '@/modules/purchase/receipt/GoodsReceiptFormPage';
import { DeliveryChallanCreatePage } from '@/modules/sales/delivery-challan/DeliveryChallanFormPage';
import {
  callsTo,
  refusal,
  renderClient,
  serveApi,
  unmountPages,
  type ApiCall,
  type ApiHandler,
} from './client-render-test-utils';
import { testSession } from './document-screen-test-utils';
import { held, ITEM_OPTIONS } from './picker-test-utils';
import { useDefaultWarehousePrefill, type WarehousePrefillForm } from './use-document-defaults';

const seen = vi.hoisted(() => ({
  form: undefined as WarehousePrefillForm | undefined,
  choose: undefined as ((itemId: string) => void) | undefined,
}));

vi.mock('@/core/forms/FormElement', async (importOriginal) => {
  const actual = await importOriginal<typeof FormElementModule>();
  const { createElement } = await import('react');
  const { useFormContext } = await import('@/core/forms/form-context');
  return {
    FormElement: (props: { children: ReactNode }) => {
      seen.form = useFormContext();
      return createElement(actual.FormElement, props);
    },
  };
});
vi.mock('@/core/options/OptionsCombobox', () => ({ OptionsCombobox: () => null }));
vi.mock('@/core/forms/SelectField', () => ({ SelectField: () => null }));
vi.mock('./DocumentLinesEditor', () => ({
  DocumentLinesEditor: (props: { onItemChosen?: (itemId: string) => void }) => {
    seen.choose = props.onItemChosen;
    return null;
  },
}));

const DEFAULT_WAREHOUSE = FULL_ITEM.defaultWarehouse;
if (DEFAULT_WAREHOUSE === null) throw new Error('The test item has no default warehouse.');
const DEFAULT_ID = DEFAULT_WAREHOUSE.id;
const OTHER_ID = '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d';
const READER: PermissionKey[] = ['masters.item.view'];
const GET_ITEM = `GET /masters/items/${FULL_ITEM.id}`;
const GET_WAREHOUSES = 'GET /masters/warehouses/options';

/** The dropdown's answer: the default warehouse (active or not) and another one. */
const warehouses = (isActive = true) => ({
  items: [
    { ...DEFAULT_WAREHOUSE, isActive },
    { id: OTHER_ID, code: 'WH-0002', name: 'Yard', isActive: true },
  ],
  truncated: false,
});

/** The one request that asks whether the default warehouse has stock: never with `include`. */
const STOCK_QUERY = { inStock: 'true', warehouseId: DEFAULT_ID, q: FULL_ITEM.code };
/**
 * The item dropdown: `inStock` tells whether the default warehouse has stock of the item. Another
 * item always matches the search, and `include` adds its item without stock, like the server.
 */
const itemOptions =
  (inStock: boolean) =>
  ({ query }: ApiCall) => ({
    items: [
      { id: PLAIN_ITEM.id, code: PLAIN_ITEM.code, name: PLAIN_ITEM.name, isActive: true },
      ...((inStock && query.warehouseId === DEFAULT_ID) || query.include === FULL_ITEM.id
        ? [{ id: FULL_ITEM.id, code: FULL_ITEM.code, name: FULL_ITEM.name, isActive: true }]
        : []),
    ],
    truncated: false,
  });
const stockQueries = (calls: ApiCall[]) => callsTo(calls, ITEM_OPTIONS).map((call) => call.query);

function form(): WarehousePrefillForm {
  if (seen.form === undefined) throw new Error('The page has no form.');
  return seen.form;
}
const warehouseId = () => form().getFieldValue('warehouseId') as string;
function choose(itemId: string): void {
  if (seen.choose === undefined) throw new Error('The form does not react to a chosen item.');
  seen.choose(itemId);
}

/** Lets answers that already arrived reach the form, before checking that nothing changed. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

beforeEach(() => {
  seen.form = undefined;
  seen.choose = undefined;
});
afterEach(() => {
  unmountPages();
  vi.unstubAllGlobals();
});

describe('useDefaultWarehousePrefill', () => {
  interface ProbeProps {
    enabled: boolean;
    saved: string;
    takesStockOut: boolean | undefined;
  }
  function Probe({ enabled, saved, takesStockOut }: ProbeProps) {
    const probe = useAppForm({
      defaultValues: { warehouseId: saved, lines: [{ itemId: FULL_ITEM.id }] },
    });
    const prefill = useDefaultWarehousePrefill(
      probe,
      enabled,
      takesStockOut === undefined ? undefined : () => takesStockOut,
    );
    seen.form = probe;
    seen.choose = prefill;
    return null;
  }

  interface Setup {
    permissions?: PermissionKey[];
    enabled?: boolean;
    /** The warehouse already on the form. */
    saved?: string;
    /** Left out: a document that brings stock in. */
    takesStockOut?: boolean;
    item?: Item;
    handlers?: Parameters<typeof serveApi>[0];
  }
  async function open(setup: Setup = {}): Promise<ApiCall[]> {
    const { permissions = READER, enabled = true, saved = '', item = FULL_ITEM } = setup;
    const calls = serveApi({
      [GET_ITEM]: () => item,
      [GET_WAREHOUSES]: () => warehouses(),
      ...setup.handlers,
    });
    const routes: RouteObject[] = [
      {
        path: '/',
        element: <Probe enabled={enabled} saved={saved} takesStockOut={setup.takesStockOut} />,
      },
    ];
    renderClient('/', testSession(permissions), routes);
    await vi.waitFor(() => {
      expect(seen.choose).toBeDefined();
    });
    return calls;
  }

  it("fills an empty warehouse with the item's default", async () => {
    await open();
    choose(FULL_ITEM.id);
    await vi.waitFor(() => {
      expect(warehouseId()).toBe(DEFAULT_ID);
    });
  });

  it('never replaces a chosen warehouse, and asks for nothing', async () => {
    const calls = await open({ saved: OTHER_ID });
    choose(FULL_ITEM.id);
    await settle();
    expect(warehouseId()).toBe(OTHER_ID);
    expect(calls).toEqual([]);
  });

  /** Opens with an item answer that waits; `answer` lets it arrive. */
  async function openWaiting(): Promise<{ calls: ApiCall[]; answer: () => void }> {
    let answer: () => void = () => undefined;
    const calls = await open({
      handlers: {
        [GET_ITEM]: () =>
          new Promise<Item>((resolve) => {
            answer = () => {
              resolve(FULL_ITEM);
            };
          }),
      },
    });
    choose(FULL_ITEM.id);
    await vi.waitFor(() => {
      expect(callsTo(calls, GET_ITEM)).toHaveLength(1);
    });
    return {
      calls,
      answer: () => {
        answer();
      },
    };
  }

  it('keeps the warehouse the user picked while the item was loading', async () => {
    const { calls, answer } = await openWaiting();
    form().setFieldValue('warehouseId', OTHER_ID);
    answer();
    await vi.waitFor(() => {
      expect(callsTo(calls, GET_WAREHOUSES)).toHaveLength(1);
    });
    await settle();
    expect(warehouseId()).toBe(OTHER_ID);
  });

  it('fills nothing when the line got another item meanwhile', async () => {
    const { calls, answer } = await openWaiting();
    form().setFieldValue('lines', [{ itemId: PLAIN_ITEM.id }]);
    answer();
    await vi.waitFor(() => {
      expect(callsTo(calls, GET_WAREHOUSES)).toHaveLength(1);
    });
    await settle();
    expect(warehouseId()).toBe('');
  });

  it.each<[string, Setup, string[]]>([
    [
      'the default warehouse is inactive',
      { handlers: { [GET_WAREHOUSES]: () => warehouses(false) } },
      [GET_ITEM, GET_WAREHOUSES],
    ],
    ['the item has none', { item: { ...FULL_ITEM, defaultWarehouse: null } }, [GET_ITEM]],
    [
      'the item can not be read',
      { handlers: { [GET_ITEM]: () => refusal(404, 'not_found', 'Not found.') } },
      [GET_ITEM],
    ],
    ['the user may not read items', { permissions: [] }, []],
    ['a saved draft is edited', { enabled: false }, []],
  ])('leaves it to the user when %s', async (_why, setup, expected) => {
    const calls = await open(setup);
    choose(FULL_ITEM.id);
    await vi.waitFor(() => {
      expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual(expected);
    });
    await settle();
    expect(warehouseId()).toBe('');
    expect(calls).toHaveLength(expected.length);
  });

  describe('where stock is taken out', () => {
    const openOut = (answer: ApiHandler) =>
      open({ takesStockOut: true, handlers: { [ITEM_OPTIONS]: answer } });

    it('fills the default warehouse when it has stock of the item', async () => {
      const calls = await openOut(itemOptions(true));
      choose(FULL_ITEM.id);
      await vi.waitFor(() => {
        expect(warehouseId()).toBe(DEFAULT_ID);
      });
      expect(stockQueries(calls)).toEqual([STOCK_QUERY]);
    });

    it.each<[string, ApiHandler]>([
      ['the default warehouse has no stock of the item', itemOptions(false)],
      ['the stock can not be read', () => refusal(500, 'internal', 'Something went wrong.')],
    ])('leaves it to the user when %s', async (_why, answer) => {
      const calls = await openOut(answer);
      choose(FULL_ITEM.id);
      await vi.waitFor(() => {
        expect(stockQueries(calls)).toEqual([STOCK_QUERY]);
      });
      await settle();
      expect(warehouseId()).toBe('');
    });

    it('keeps the warehouse the user picked while the stock was read', async () => {
      const stock = held<unknown>();
      const calls = await openOut(() => stock.promise);
      choose(FULL_ITEM.id);
      await vi.waitFor(() => {
        expect(stockQueries(calls)).toEqual([STOCK_QUERY]);
      });
      form().setFieldValue('warehouseId', OTHER_ID);
      stock.answer({
        items: [{ id: FULL_ITEM.id, code: FULL_ITEM.code, name: FULL_ITEM.name, isActive: true }],
        truncated: false,
      });
      await settle();
      expect(warehouseId()).toBe(OTHER_ID);
    });

    it('asks for no stock when the default warehouse is inactive', async () => {
      const calls = await open({
        takesStockOut: true,
        handlers: { [GET_WAREHOUSES]: () => warehouses(false), [ITEM_OPTIONS]: itemOptions(true) },
      });
      choose(FULL_ITEM.id);
      await vi.waitFor(() => {
        expect(callsTo(calls, GET_WAREHOUSES)).toHaveLength(1);
      });
      await settle();
      expect(warehouseId()).toBe('');
      expect(stockQueries(calls)).toEqual([]);
    });
  });
});

describe('the forms that use it', () => {
  /** Opens a new document and chooses the item on its first line, after `fill`. */
  async function chooseOn(element: ReactNode, inStock: boolean, fill?: () => void) {
    const calls = serveApi({
      [GET_ITEM]: () => FULL_ITEM,
      [GET_WAREHOUSES]: () => warehouses(),
      [ITEM_OPTIONS]: itemOptions(inStock),
    });
    renderClient('/', testSession(READER), [{ path: '/', element }]);
    await vi.waitFor(() => {
      expect(seen.choose).toBeDefined();
    });
    // Two active warehouses, so the form opens without one.
    expect(warehouseId()).toBe('');
    fill?.();
    form().setFieldValue('lines[0].itemId', FULL_ITEM.id);
    choose(FULL_ITEM.id);
    return calls;
  }
  const direction = (value: string) => () => {
    form().setFieldValue('lines[0].direction', value);
  };

  // No stock anywhere: a document that brings stock in fills the warehouse and never asks.
  it.each<[string, ReactNode, (() => void)?]>([
    ['opening stock', <OpeningStockCreatePage key="page" />],
    ['goods receipt', <GoodsReceiptCreatePage key="page" />],
    [
      'stock adjustment, a line that adds',
      <StockAdjustmentCreatePage key="page" />,
      direction('IN'),
    ],
  ])('new %s: fills the warehouse without asking for stock', async (_name, element, fill) => {
    const calls = await chooseOn(element, false, fill);
    await vi.waitFor(() => {
      expect(warehouseId()).toBe(DEFAULT_ID);
    });
    expect(stockQueries(calls)).toEqual([]);
  });

  describe.each<[string, ReactNode, (() => void)?]>([
    ['delivery challan', <DeliveryChallanCreatePage key="page" />],
    [
      'stock adjustment, a line that removes',
      <StockAdjustmentCreatePage key="page" />,
      direction('OUT'),
    ],
    ['stock adjustment, a line without a direction yet', <StockAdjustmentCreatePage key="page" />],
  ])('new %s', (_name, element, fill) => {
    it('fills the warehouse when it has stock of the item', async () => {
      const calls = await chooseOn(element, true, fill);
      await vi.waitFor(() => {
        expect(warehouseId()).toBe(DEFAULT_ID);
      });
      expect(stockQueries(calls)).toEqual([STOCK_QUERY]);
    });

    it('leaves the warehouse empty when it has none', async () => {
      const calls = await chooseOn(element, false, fill);
      await vi.waitFor(() => {
        expect(stockQueries(calls)).toEqual([STOCK_QUERY]);
      });
      await settle();
      expect(warehouseId()).toBe('');
    });
  });
});
