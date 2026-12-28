/** Warehouses: API hooks, list config and page paths (built from the UOM reference). */
import {
  nextCodeResponseSchema,
  warehouseListQuerySchema,
  warehouseListResponseSchema,
  warehouseSchema,
  type Warehouse,
  type WarehouseInput,
} from '@erp/shared';
import { useQuery } from '@tanstack/react-query';
import type { ListConfig } from '@/components/data-table/list-state';
import { api } from '@/core/api/client';
import { INVENTORY_KEY } from '@/core/api/shared-query-keys';
import { createMasterApi } from '../master-api';

const PATH = '/masters/warehouses';

export const warehouseApi = createMasterApi<Warehouse, WarehouseInput>({
  path: PATH,
  key: ['masters', 'warehouse'],
  recordSchema: warehouseSchema,
  listSchema: warehouseListResponseSchema,
  exportFileName: 'warehouses.xlsx',
  // Stock lists (e.g. the items in stock) count active warehouses only.
  relatedKeys: [INVENTORY_KEY],
});

/** Query key of the suggested next code (`GET /masters/warehouses/next-code`). */
export const warehouseNextCodeKey = [...warehouseApi.keys.all, 'next-code'] as const;

/**
 * The suggested code for a new warehouse. Always fetched fresh and dropped as soon as the New page
 * closes (`staleTime` / `gcTime` 0): a cached suggestion would repeat a code another user (or this
 * user's last save) has already taken. The server re-checks uniqueness on save either way.
 */
export function useWarehouseNextCode() {
  return useQuery({
    queryKey: warehouseNextCodeKey,
    queryFn: ({ signal }) => api.get(`${PATH}/next-code`, nextCodeResponseSchema, { signal }),
    staleTime: 0,
    gcTime: 0,
  });
}

type WarehouseSort = NonNullable<ReturnType<typeof warehouseListQuerySchema.parse>['sort']>;

/** Sortable columns come from the shared list query schema, so they match the API. */
export const WAREHOUSE_LIST: ListConfig<WarehouseSort> = {
  sortable: warehouseListQuerySchema.shape.sort.unwrap().options,
};

export const warehousePaths = {
  list: PATH,
  create: `${PATH}/new`,
  view: (id: string) => `${PATH}/${id}`,
  edit: (id: string) => `${PATH}/${id}/edit`,
};
