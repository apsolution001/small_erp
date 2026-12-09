/**
 * TanStack Query hooks every master gets from its endpoints (one call per master, in
 * `<feature>.api.ts`):
 *
 *   GET    /masters/<plural>?page&pageSize&q&sort&dir&status   list      → useList
 *   GET    /masters/<plural>/options?q&include                 dropdown  → options (combobox)
 *   GET    /masters/<plural>/:id                               one       → useRecord
 *   POST   /masters/<plural>                                   create    → useCreate
 *   PATCH  /masters/<plural>/:id                               edit      → useUpdate
 *   POST   /masters/<plural>/:id/deactivate | activate         status    → useSetActive
 *   GET    /masters/<plural>/export?q&sort&dir&status          CSV       → useExport
 *
 * Saving or (de)activating refreshes the master's lists and dropdown options and puts the saved
 * record straight into the cache, so its View page shows it without another request.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { z } from 'zod';
import { api } from '@/core/api/client';
import { saveFile } from '@/core/api/save-file';
import type { ListQueryParams } from '@/components/data-table/list-state';
import { createOptionsSource, type OptionsSource } from '@/core/options/options';

interface MasterRecord {
  readonly id: string;
  readonly isActive: boolean;
}

interface MasterListPage<TRecord> {
  readonly items: readonly TRecord[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
}

export interface MasterApiConfig<TRecord extends MasterRecord> {
  /** API path below `/api`, e.g. `/masters/uoms`. */
  readonly path: string;
  /** Query-key prefix, e.g. `['masters', 'uom']`. */
  readonly key: readonly [string, string];
  /** Shared response schemas (`uomSchema`, `uomListResponseSchema`). */
  readonly recordSchema: z.ZodType<TRecord>;
  readonly listSchema: z.ZodType<MasterListPage<TRecord>>;
  /** File name of the CSV export when the server sends none, e.g. `units.csv`. */
  readonly exportFileName: string;
}

export function createMasterApi<TRecord extends MasterRecord, TInput>(
  config: MasterApiConfig<TRecord>,
) {
  const { path, recordSchema, listSchema } = config;
  const keys = {
    all: config.key,
    lists: [...config.key, 'list'] as const,
    list: (query: ListQueryParams) => [...config.key, 'list', query] as const,
    detail: (id: string) => [...config.key, 'detail', id] as const,
    options: [...config.key, 'options'] as const,
  };
  const options: OptionsSource = createOptionsSource(path, keys.options);

  /** After a save: refresh lists and dropdowns, cache the saved record. */
  function useAfterSave() {
    const queryClient = useQueryClient();
    return (record: TRecord) => {
      queryClient.setQueryData(keys.detail(record.id), record);
      void queryClient.invalidateQueries({ queryKey: keys.lists });
      void queryClient.invalidateQueries({ queryKey: keys.options });
    };
  }

  return {
    keys,
    /** Combobox source for forms that reference this master. */
    options,

    /** One page of the list; the previous page stays visible while the next one loads. */
    useList(query: ListQueryParams) {
      return useQuery({
        queryKey: keys.list(query),
        queryFn: ({ signal }) => api.get(path, listSchema, { query, signal }),
        placeholderData: keepPreviousData,
      });
    },

    /** One record; pass `null` (malformed URL id) to request nothing. */
    useRecord(id: string | null) {
      return useQuery({
        queryKey: keys.detail(id ?? ''),
        queryFn: ({ signal }) => api.get(`${path}/${id ?? ''}`, recordSchema, { signal }),
        enabled: id !== null,
      });
    },

    useCreate() {
      const afterSave = useAfterSave();
      return useMutation({
        mutationFn: (input: TInput) => api.post(path, recordSchema, input),
        onSuccess: afterSave,
      });
    },

    useUpdate(id: string) {
      const afterSave = useAfterSave();
      return useMutation({
        mutationFn: (input: TInput) => api.patch(`${path}/${id}`, recordSchema, input),
        onSuccess: afterSave,
      });
    },

    /** `mutateAsync(false)` deactivates, `mutateAsync(true)` activates. */
    useSetActive(id: string) {
      const afterSave = useAfterSave();
      return useMutation({
        mutationFn: (active: boolean) =>
          api.post(`${path}/${id}/${active ? 'activate' : 'deactivate'}`, recordSchema),
        onSuccess: afterSave,
      });
    },

    /** Downloads the CSV of the current filters (`toListQuery(state, { paging: false })`). */
    useExport() {
      return useMutation({
        mutationFn: async (query: ListQueryParams) => {
          saveFile(await api.download(`${path}/export`, config.exportFileName, { query }));
        },
      });
    },
  };
}
