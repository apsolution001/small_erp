/**
 * Items: API hooks, list config and page paths (copied from the UOM reference, plus the item type
 * filter and the auto code suggestion).
 */
import {
  ITEM_TYPES,
  itemListQuerySchema,
  itemListResponseSchema,
  itemSchema,
  itemTypeSchema,
  nextCodeResponseSchema,
  optionsResponseSchema,
  type Item,
  type ItemInput,
  type ItemType,
} from '@erp/shared';
import { useQuery } from '@tanstack/react-query';
import type { ListConfig } from '@/components/data-table/list-state';
import { api } from '@/core/api/client';
import { DASHBOARD_WIDGETS_KEY, INVENTORY_KEY } from '@/core/api/shared-query-keys';
import type { OptionsSource } from '@/core/options/options';
import { createMasterApi } from '../master-api';

const PATH = '/masters/items';

export const itemApi = createMasterApi<Item, ItemInput>({
  path: PATH,
  key: ['masters', 'item'],
  recordSchema: itemSchema,
  listSchema: itemListResponseSchema,
  exportFileName: 'items.xlsx',
  // Low stock follows the item's reorder level and active state.
  relatedKeys: [INVENTORY_KEY, DASHBOARD_WIDGETS_KEY],
});

/** Query key of the suggested next code (below the item key, so item invalidations reach it). */
export const itemNextCodeKey = ['masters', 'item', 'next-code'] as const;

/**
 * `GET /masters/items/next-code`: the suggested code of a new item (`ITEM-0001` …). Never cached:
 * every New page asks again, so the suggestion follows items saved in the meantime.
 */
export function useItemNextCode() {
  return useQuery({
    queryKey: itemNextCodeKey,
    queryFn: ({ signal }) => api.get(`${PATH}/next-code`, nextCodeResponseSchema, { signal }),
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
}

type ItemSort = NonNullable<ReturnType<typeof itemListQuerySchema.parse>['sort']>;

/** Sortable columns and the item type filter come from the shared schemas, so they match the API. */
export const ITEM_LIST: ListConfig<ItemSort> = {
  sortable: itemListQuerySchema.shape.sort.unwrap().options,
  filters: { itemType: itemTypeSchema.options },
};

/**
 * Item dropdown limited to one item type (`GET /masters/items/options?itemType=FG`), e.g. the
 * finished goods / raw material / scrap sections of Daily Production. Its cache keys sit below the
 * item options key, so saving an item refreshes them too.
 */
function itemOptionsOfType(itemType: ItemType): OptionsSource {
  return {
    key: [...itemApi.keys.options, itemType],
    fetch: (query, signal) =>
      api.get(`${PATH}/options`, optionsResponseSchema, {
        query: { ...query, itemType },
        signal,
      }),
  };
}

/** One source per fixed item type (module constants, so their query keys stay stable). */
export const itemOptionsByType: Readonly<Record<ItemType, OptionsSource>> = {
  RM: itemOptionsOfType('RM'),
  FG: itemOptionsOfType('FG'),
  SCRAP: itemOptionsOfType('SCRAP'),
};

/** Sales items only (`GET /masters/items/options?isSales=true`): the sales order's item picker. */
export const salesItemOptions: OptionsSource = {
  key: [...itemApi.keys.options, 'sales'],
  fetch: (query, signal) =>
    api.get(`${PATH}/options`, optionsResponseSchema, {
      query: { ...query, isSales: 'true' },
      signal,
    }),
};

/** Purchase items only (`GET /masters/items/options?isPurchase=true`): the purchase order's picker. */
export const purchaseItemOptions: OptionsSource = {
  key: [...itemApi.keys.options, 'purchase'],
  fetch: (query, signal) =>
    api.get(`${PATH}/options`, optionsResponseSchema, {
      query: { ...query, isPurchase: 'true' },
      signal,
    }),
};

const inStockSources = new Map<string, OptionsSource>();

/**
 * Items that can be taken out of stock (`GET /masters/items/options?inStock=true`): stock above 0
 * in `warehouseId`, or in any active warehouse while none is chosen (`''`); of one type when given. Made
 * once per warehouse and type. The key sits under `['inventory']`, not the item options key: every
 * post or cancel that moves stock refreshes it, and so does saving an item.
 */
export function inStockItemOptions(warehouseId: string, itemType?: ItemType): OptionsSource {
  const cacheKey = `${itemType ?? ''}|${warehouseId}`;
  const made = inStockSources.get(cacheKey);
  if (made !== undefined) return made;
  const source: OptionsSource = {
    key: [...INVENTORY_KEY, 'item-options', itemType ?? '', warehouseId],
    fetch: (query, signal) =>
      api.get(`${PATH}/options`, optionsResponseSchema, {
        query: {
          ...query,
          itemType,
          inStock: 'true',
          warehouseId: warehouseId === '' ? undefined : warehouseId,
        },
        signal,
      }),
    emptyText: warehouseId === '' ? 'No item with stock.' : 'No item with stock in this warehouse.',
  };
  inStockSources.set(cacheKey, source);
  return source;
}

/** `RM` → "Raw material" (the backend's fixed list). */
export function itemTypeLabel(type: ItemType): string {
  return ITEM_TYPES[type];
}

export const itemPaths = {
  list: '/masters/items',
  create: '/masters/items/new',
  view: (id: string) => `/masters/items/${id}`,
  edit: (id: string) => `/masters/items/${id}/edit`,
};
