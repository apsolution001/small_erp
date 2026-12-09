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
  type Item,
  type ItemInput,
  type ItemType,
} from '@erp/shared';
import { useQuery } from '@tanstack/react-query';
import type { ListConfig } from '@/components/data-table/list-state';
import { api } from '@/core/api/client';
import { createMasterApi } from '../master-api';

const PATH = '/masters/items';

export const itemApi = createMasterApi<Item, ItemInput>({
  path: PATH,
  key: ['masters', 'item'],
  recordSchema: itemSchema,
  listSchema: itemListResponseSchema,
  exportFileName: 'items.csv',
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
