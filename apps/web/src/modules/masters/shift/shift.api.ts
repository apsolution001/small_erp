/** Shifts: API hooks, list config and page paths (built from Payment terms). */
import {
  shiftListQuerySchema,
  shiftListResponseSchema,
  shiftSchema,
  type Shift,
  type ShiftInput,
} from '@erp/shared';
import type { ListConfig } from '@/components/data-table/list-state';
import { createMasterApi } from '../master-api';

export const shiftApi = createMasterApi<Shift, ShiftInput>({
  path: '/masters/shifts',
  key: ['masters', 'shift'],
  recordSchema: shiftSchema,
  listSchema: shiftListResponseSchema,
  exportFileName: 'shifts.xlsx',
});

type ShiftSort = NonNullable<ReturnType<typeof shiftListQuerySchema.parse>['sort']>;

/** Sortable columns come from the shared list query schema, so they match the API. */
export const SHIFT_LIST: ListConfig<ShiftSort> = {
  sortable: shiftListQuerySchema.shape.sort.unwrap().options,
};

export const shiftPaths = {
  list: '/masters/shifts',
  create: '/masters/shifts/new',
  view: (id: string) => `/masters/shifts/${id}`,
  edit: (id: string) => `/masters/shifts/${id}/edit`,
};
