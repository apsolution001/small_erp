/**
 * Bins (inside warehouses that use bins): API hooks, list config and page paths (master pattern of
 * `masters/uom`), plus the per-warehouse bin dropdown every stock line uses.
 *
 *   GET /inventory/bins/options?warehouseId&q&include  → binOptionsSource(warehouseId)
 *                                                        useWarehouseBins(warehouseId).usesBins
 */
import {
  binListQuerySchema,
  binListResponseSchema,
  binOptionsResponseSchema,
  binSchema,
  type Bin,
  type BinInput,
} from '@erp/shared';
import { useQuery } from '@tanstack/react-query';
import type { ListConfig } from '@/components/data-table/list-state';
import { isUuid } from '@/components/document/document-list';
import type { DocumentLineBinColumn } from '@/components/document/DocumentLinesEditor';
import { api } from '@/core/api/client';
import type { OptionsSource } from '@/core/options/options';
import { createMasterApi } from '@/modules/masters/master-api';

const PATH = '/inventory/bins';

export const binApi = createMasterApi<Bin, BinInput>({
  path: PATH,
  key: ['inventory', 'bin'],
  recordSchema: binSchema,
  listSchema: binListResponseSchema,
  exportFileName: 'bins.xlsx',
});

/** Combobox source of ONE warehouse's active bins (saved value added with `include`). */
export function binOptionsSource(warehouseId: string): OptionsSource {
  return {
    key: [...binApi.keys.options, warehouseId],
    fetch: (query, signal) =>
      api.get(`${PATH}/options`, binOptionsResponseSchema, {
        query: { ...query, warehouseId },
        signal,
      }),
  };
}

/**
 * Whether the chosen warehouse keeps stock in bins (the form shows the bin field only then).
 * `null` while no warehouse is chosen or the answer is loading.
 */
export function useWarehouseUsesBins(warehouseId: string | null | undefined): boolean | null {
  const id = warehouseId ?? '';
  const source = binOptionsSource(id);
  const query = useQuery({
    queryKey: [...source.key, 'uses-bins'],
    queryFn: ({ signal }) =>
      api.get(`${PATH}/options`, binOptionsResponseSchema, {
        query: { warehouseId: id },
        signal,
      }),
    enabled: id !== '',
  });
  if (id === '' || query.data === undefined) return null;
  return query.data.usesBins;
}

/** A form's bin text as API input: `''` (none chosen) → `null`. */
export function binIdOrNull(value: string | null | undefined): string | null {
  return value === undefined || value === null || value === '' ? null : value;
}

/**
 * The bin column of a lines editor for `warehouseId`: one column while that warehouse uses bins,
 * none otherwise (the bin is hidden; the API refuses one there anyway).
 */
export function useBinColumn(
  warehouseId: string | null | undefined,
  field: DocumentLineBinColumn['field'] = 'binId',
  header = 'Bin',
): DocumentLineBinColumn[] {
  const usesBins = useWarehouseUsesBins(warehouseId);
  return usesBins === true && warehouseId ? [{ field, header, warehouseId }] : [];
}

type BinSort = NonNullable<ReturnType<typeof binListQuerySchema.parse>['sort']>;

/** Sortable columns from the shared list query schema, so they match the API. */
export const BIN_LIST: ListConfig<BinSort> = {
  sortable: binListQuerySchema.shape.sort.unwrap().options,
};

/** Filters kept in the URL: the warehouse. */
export const BIN_URL_FILTERS = { warehouseId: isUuid };

export const binPaths = {
  list: PATH,
  create: `${PATH}/new`,
  view: (id: string) => `${PATH}/${id}`,
  edit: (id: string) => `${PATH}/${id}/edit`,
};
