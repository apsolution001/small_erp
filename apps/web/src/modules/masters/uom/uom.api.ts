/**
 * Units of measure: API hooks, list config and page paths. The reference master screen: Wave 1
 * masters copy this folder (see `docs/FOLDER_STRUCTURE.md` → "Building a master screen").
 */
import {
  uomListQuerySchema,
  uomListResponseSchema,
  uomSchema,
  type Uom,
  type UomInput,
} from '@erp/shared';
import type { ListConfig } from '@/components/data-table/list-state';
import { createMasterApi } from '../master-api';

export const uomApi = createMasterApi<Uom, UomInput>({
  path: '/masters/uoms',
  key: ['masters', 'uom'],
  recordSchema: uomSchema,
  listSchema: uomListResponseSchema,
  exportFileName: 'units.xlsx',
});

type UomSort = NonNullable<ReturnType<typeof uomListQuerySchema.parse>['sort']>;

/** Sortable columns come from the shared list query schema, so they match the API. */
export const UOM_LIST: ListConfig<UomSort> = {
  sortable: uomListQuerySchema.shape.sort.unwrap().options,
};

export const uomPaths = {
  list: '/masters/uoms',
  create: '/masters/uoms/new',
  view: (id: string) => `/masters/uoms/${id}`,
  edit: (id: string) => `/masters/uoms/${id}/edit`,
};
