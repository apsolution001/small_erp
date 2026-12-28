/**
 * Test helpers to use the REAL dropdowns (`OptionsCombobox`, `SearchableSelect`) of a page mounted
 * with `renderClient`: open one, read what it offers, choose. Only the browser part (Radix popover,
 * cmdk list) is replaced, by plain elements. A test file mocks both:
 *
 *   vi.mock('@/components/ui/popover', async () =>
 *     (await import('@/components/document/picker-test-utils')).popoverMock());
 *   vi.mock('@/components/ui/command', async () =>
 *     (await import('@/components/document/picker-test-utils')).commandMock());
 *
 * Also a small stock API (`serveStock`) that answers the item dropdown the way the server does.
 * Test-only: imported by `*.test.tsx` files, never by the app.
 */
import type { Option, PermissionKey } from '@erp/shared';
import { createContext, use, type ReactNode } from 'react';
import type { RouteObject } from 'react-router';
import { expect, vi } from 'vitest';
import type { QueryClient } from '@tanstack/react-query';
import {
  callsTo,
  renderClient,
  serveApi,
  type ApiCall,
  type ApiHandler,
  type ClientPage,
} from './client-render-test-utils';
import { testSession } from './document-screen-test-utils';
import type { MiniElement } from './mini-dom-test-utils';

/** What the user can do with an element: the mini DOM dispatches no events. */
const toggles = new WeakMap<object, (open: boolean) => void>();
const selects = new WeakMap<object, () => void>();
const searches = new WeakMap<object, (text: string) => void>();

/** A ref that remembers the element's handler of the latest render. */
function remember<T>(map: WeakMap<object, T>, handler: T) {
  return (element: object | null) => {
    if (element !== null) map.set(element, handler);
  };
}

/** `@/components/ui/popover`: the trigger, and the content below it while open. */
export function popoverMock() {
  const OpenContext = createContext(false);
  return {
    Popover: (props: {
      open: boolean;
      onOpenChange: (open: boolean) => void;
      children: ReactNode;
    }) => (
      <div ref={remember(toggles, props.onOpenChange)}>
        <OpenContext value={props.open}>{props.children}</OpenContext>
      </div>
    ),
    PopoverTrigger: (props: { children: ReactNode }) => props.children,
    PopoverContent: (props: { children: ReactNode }) =>
      use(OpenContext) ? <section>{props.children}</section> : null,
  };
}

/** `@/components/ui/command`: a list; the text for an empty list is a `<p>`. */
export function commandMock() {
  const Children = (props: { children?: ReactNode }) => props.children;
  return {
    Command: Children,
    CommandList: Children,
    CommandGroup: Children,
    CommandEmpty: (props: { children: ReactNode }) => <p>{props.children}</p>,
    CommandInput: (props: { onValueChange: (text: string) => void }) => (
      <hr ref={remember(searches, props.onValueChange)} />
    ),
    CommandItem: (props: { onSelect: () => void; children: ReactNode }) => (
      <li ref={remember(selects, props.onSelect)}>{props.children}</li>
    ),
  };
}

export interface Picker {
  /** The chosen option's text on the button, else the placeholder. */
  readonly shown: () => string;
  /** Opens the list, like a click; waits until it is there. */
  readonly open: () => Promise<void>;
  readonly close: () => Promise<void>;
  /** Types in the search box of the open list. */
  readonly search: (text: string) => void;
  /** The options of the open list, in order. */
  readonly offered: () => string[];
  /** What the open list says instead of options; `null` while it has some (like cmdk). */
  readonly emptyText: () => string | null;
  /** Opens the list, waits for the option and chooses it. */
  readonly choose: (label: string) => Promise<void>;
}

/** The dropdown whose button has this id: the field's name, e.g. `lines[0].itemId`. */
export function picker(page: ClientPage, id: string): Picker {
  const find = () => page.elements('button').find((button) => button.getAttribute('id') === id);
  const button = (): MiniElement => {
    const found = find();
    if (found === undefined) throw new Error(`The page has no dropdown "${id}".`);
    return found;
  };
  const list = () =>
    button().parentNode?.childNodes.find((node) => node.nodeName.toLowerCase() === 'section') as
      MiniElement | undefined;
  const parts = (tag: string) => {
    const open = list();
    if (open === undefined) throw new Error(`The dropdown "${id}" is not open.`);
    return open.descendants().filter((element) => element.nodeName.toLowerCase() === tag);
  };
  const toggle = async (open: boolean) => {
    const trigger = button();
    if (trigger.hasAttribute('disabled')) throw new Error(`The dropdown "${id}" is disabled.`);
    toggles.get(trigger.parentNode ?? {})?.(open);
    await vi.waitFor(() => {
      expect(list() !== undefined).toBe(open);
    });
  };
  const offered = () => parts('li').map((item) => item.textContent);
  return {
    shown: () => button().textContent,
    open: () => toggle(true),
    close: () => toggle(false),
    search: (text) => searches.get(parts('hr')[0] ?? {})?.(text),
    offered,
    emptyText: () => (offered().length > 0 ? null : (parts('p')[0]?.textContent ?? null)),
    choose: async (label) => {
      await toggle(true);
      await vi.waitFor(() => {
        expect(offered()).toContain(label);
      });
      selects.get(parts('li').find((item) => item.textContent === label) ?? {})?.();
      await vi.waitFor(() => {
        expect(button().textContent).toBe(label);
      });
    },
  };
}

const option = (id: string, code: string, name: string): Option => ({
  id,
  code,
  name,
  isActive: true,
});
export const MAIN = option('6c7d8e9f-0a1b-4c2d-9e3f-4a5b6c7d8e9f', 'MAIN', 'Main store');
export const YARD = option('1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', 'YARD', 'Back yard');
export const ROD = option('3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f', 'ITEM-0001', 'Steel rod');
export const BOLT = option('5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a8b', 'ITEM-0002', 'Bolt');
export const PIPE = option('7f8a9b0c-1d2e-4f3a-9b4c-5d6e7f8a9b0c', 'ITEM-0003', 'Pipe');
/** An option as the dropdown shows it. */
export const label = (entry: Option) => `${entry.code ?? ''} — ${entry.name}`;

export const ITEM_OPTIONS = 'GET /masters/items/options';

/** Items with stock, by warehouse id. Change it between requests, or give a promise to hold one. */
export type Stock = Record<string, Option[] | Promise<Option[]>>;

/**
 * The API of a stock form: two warehouses without bins, and the item dropdown, which offers every
 * item, or with `inStock` those with stock (in `warehouseId`, else anywhere), plus `include`.
 */
export function serveStock(
  stock: Stock,
  handlers: Readonly<Record<string, ApiHandler>> = {},
): ApiCall[] {
  const every = [ROD, BOLT, PIPE];
  return serveApi({
    'GET /masters/warehouses/options': () => ({ items: [MAIN, YARD], truncated: false }),
    'GET /inventory/bins/options': () => ({ items: [], truncated: false, usesBins: false }),
    [ITEM_OPTIONS]: async ({ query }) => {
      const { inStock, warehouseId, include } = query;
      const lists =
        inStock !== 'true'
          ? [every]
          : warehouseId === undefined
            ? await Promise.all(Object.values(stock).map((items) => Promise.resolve(items)))
            : [(await stock[warehouseId]) ?? []];
      const ids = new Set(lists.flat().map((item) => item.id));
      const items = every.filter((item) => ids.has(item.id) || item.id === include);
      return { items, truncated: false };
    },
    ...handlers,
  });
}

/** The latest request of the item dropdown: its whole query. */
export const lastItemQuery = (calls: readonly ApiCall[]) =>
  callsTo(calls, ITEM_OPTIONS).at(-1)?.query;

/** Mounts a form at `url` with the app's `staleTime`, so only a refresh asks the API again. */
export async function openForm(
  url: string,
  routes: RouteObject[],
  fill?: (client: QueryClient) => void,
  permissions: PermissionKey[] = [],
): Promise<ClientPage> {
  const page = renderClient(url, testSession(permissions), routes, (client) => {
    client.setDefaultOptions({ queries: { retry: false, staleTime: 30_000 } });
    fill?.(client);
  });
  await vi.waitFor(() => {
    expect(page.elements('form')).toHaveLength(1);
  });
  return page;
}

/** An answer the test gives later. */
export function held<T>(): { readonly promise: Promise<T>; readonly answer: (value: T) => void } {
  let answer: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    answer = resolve;
  });
  return { promise, answer };
}
