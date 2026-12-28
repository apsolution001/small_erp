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
 *   GET    /masters/<plural>/export?q&sort&dir&status          Excel     → useExport
 *
 * Saving or (de)activating refreshes the master's lists and dropdown options and puts the saved
 * record straight into the cache, so its View page shows it without another request.
 *
 * A master whose one record carries more than its list row (a customer with its contact persons)
 * sets `detailSchema`: GET /:id, create and update answer with it. (De)activate still answers the
 * list-row shape, so that answer is merged into the cached record instead of replacing it.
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
  /** File name of the Excel export when the server sends none, e.g. `units.xlsx`. */
  readonly exportFileName: string;
  /**
   * Query-key prefixes of other screens that show what a save of this master writes (a
   * customer's contact persons on CRM → Contact Persons): refreshed after every save and
   * (de)activation.
   */
  readonly relatedKeys?: readonly (readonly unknown[])[];
}

/**
 * `detailSchema` is required exactly when the record type is richer than the list row (`TDetail`
 * given), and may be left out otherwise (then the record is the list row).
 */
export type MasterDetailConfig<TRecord, TDetail> = [TRecord] extends [TDetail]
  ? { readonly detailSchema?: z.ZodType<TDetail> }
  : { readonly detailSchema: z.ZodType<TDetail> };

export function createMasterApi<
  TRecord extends MasterRecord,
  TInput,
  TDetail extends TRecord = TRecord,
>(config: MasterApiConfig<TRecord> & MasterDetailConfig<TRecord, TDetail>) {
  const { path, recordSchema, listSchema, relatedKeys = [] } = config;
  // Sound by `MasterDetailConfig`: without a detail schema, `TDetail` is `TRecord`.
  const detailSchema = (config.detailSchema ?? recordSchema) as z.ZodType<TDetail>;
  const hasDetail = config.detailSchema !== undefined;
  const keys = {
    all: config.key,
    lists: [...config.key, 'list'] as const,
    list: (query: ListQueryParams) => [...config.key, 'list', query] as const,
    detail: (id: string) => [...config.key, 'detail', id] as const,
    options: [...config.key, 'options'] as const,
  };
  const options: OptionsSource = createOptionsSource(path, keys.options);

  /** After a save: refresh lists, dropdowns and related screens, cache the saved record. */
  function useAfterSave() {
    const queryClient = useQueryClient();
    return (record: TDetail) => {
      queryClient.setQueryData(keys.detail(record.id), record);
      void queryClient.invalidateQueries({ queryKey: keys.lists });
      void queryClient.invalidateQueries({ queryKey: keys.options });
      for (const queryKey of relatedKeys) void queryClient.invalidateQueries({ queryKey });
    };
  }

  /**
   * After (de)activating: refresh lists, dropdowns and related screens. The answer is the list row:
   * it replaces the cached record of a plain master, and is merged into the cached detail of a
   * richer one (its extra parts, e.g. contact persons, do not change with the status).
   */
  function useAfterStatusChange() {
    const queryClient = useQueryClient();
    return (record: TRecord) => {
      if (hasDetail) {
        queryClient.setQueryData<TDetail>(keys.detail(record.id), (cached) =>
          cached === undefined ? undefined : { ...cached, ...record },
        );
      } else {
        queryClient.setQueryData(keys.detail(record.id), record);
      }
      void queryClient.invalidateQueries({ queryKey: keys.lists });
      void queryClient.invalidateQueries({ queryKey: keys.options });
      for (const queryKey of relatedKeys) void queryClient.invalidateQueries({ queryKey });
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
        queryFn: ({ signal }) => api.get(`${path}/${id ?? ''}`, detailSchema, { signal }),
        enabled: id !== null,
      });
    },

    useCreate() {
      const afterSave = useAfterSave();
      return useMutation({
        mutationFn: (input: TInput) => api.post(path, detailSchema, input),
        onSuccess: afterSave,
      });
    },

    useUpdate(id: string) {
      const afterSave = useAfterSave();
      return useMutation({
        mutationFn: (input: TInput) => api.patch(`${path}/${id}`, detailSchema, input),
        onSuccess: afterSave,
      });
    },

    /** `mutateAsync(false)` deactivates, `mutateAsync(true)` activates. */
    useSetActive(id: string) {
      const afterStatusChange = useAfterStatusChange();
      return useMutation({
        mutationFn: (active: boolean) =>
          api.post(`${path}/${id}/${active ? 'activate' : 'deactivate'}`, recordSchema),
        onSuccess: afterStatusChange,
      });
    },

    /** Downloads the Excel file of the current filters (`toListQuery(state, { paging: false })`). */
    useExport() {
      return useMutation({
        mutationFn: async (query: ListQueryParams) => {
          saveFile(await api.download(`${path}/export`, config.exportFileName, { query }));
        },
      });
    },
  };
}
