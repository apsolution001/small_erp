/**
 * TanStack Query hooks every document gets from its endpoints (one call per document, in
 * `<feature>.api.ts`), following the life cycle of `@erp/shared` core/documents.ts:
 *
 *   GET    <path>?page&pageSize&q&sort&dir&status&dateFrom&dateTo&…   list          → useList
 *   GET    <path>/:id                                                one           → useRecord
 *   POST   <path>                (full input → DRAFT)                create        → useCreate
 *   PATCH  <path>/:id            (DRAFT only, full input)            edit          → useUpdate
 *   DELETE <path>/:id            (DRAFT only)                        delete        → useDelete
 *   POST   <path>/:id/post       (number + stock)                    post          → usePost
 *   POST   <path>/:id/cancel     (reverses stock)                    cancel        → useCancel
 *   GET    <path>/export?<list filters>                              Excel         → useExport
 *
 * Saving caches the saved document. Delete, post and cancel refresh the document and its lists,
 * plus `related` keys: data the action changes elsewhere (a GRN post changes the PO's received
 * quantities and the stock reports). Their answers are not parsed: the next read shows the
 * server's state, so an action that succeeded never shows as failed. A document whose save already
 * changes other data (a sales order takes its quotation) sets `relatedOnSave`.
 *
 * The dashboard's figures count posted documents, so they refresh after post and cancel, and after
 * a save with `relatedOnSave` (it may post the document). Drafts are in no figure.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import type { ListQueryParams } from '@/components/data-table/list-state';
import { api } from '@/core/api/client';
import { saveFile } from '@/core/api/save-file';
import { DASHBOARD_WIDGETS_KEY } from '@/core/api/shared-query-keys';

interface DocumentRecord {
  readonly id: string;
}

interface DocumentListPage<TRow> {
  readonly items: readonly TRow[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
}

export interface DocumentApiConfig<TRecord extends DocumentRecord, TRow extends DocumentRecord> {
  /** API path below `/api`, e.g. `/purchase/orders`. */
  readonly path: string;
  /** Query-key prefix, e.g. `['purchase', 'order']`. */
  readonly key: readonly [string, string];
  /** Shared answer schemas (`purchaseOrderSchema`, `purchaseOrderListResponseSchema`). */
  readonly recordSchema: z.ZodType<TRecord>;
  readonly listSchema: z.ZodType<DocumentListPage<TRow>>;
  /** File name of the Excel export when the server sends none, e.g. `purchase-orders.xlsx`. */
  readonly exportFileName: string;
  /** Other query-key prefixes to refresh after delete / post / cancel. */
  readonly related?: readonly (readonly unknown[])[];
  /** `true`: refresh `related` and the dashboard's figures after create and edit too. */
  readonly relatedOnSave?: boolean;
}

/** Delete, post and cancel answers are not read (see the file comment). */
const anyAnswer = z.unknown();

export function createDocumentApi<
  TRecord extends DocumentRecord,
  TRow extends DocumentRecord,
  TInput,
>(config: DocumentApiConfig<TRecord, TRow>) {
  const { path, recordSchema, listSchema } = config;
  const keys = {
    all: config.key,
    lists: [...config.key, 'list'] as const,
    list: (query: ListQueryParams) => [...config.key, 'list', query] as const,
    detail: (id: string) => [...config.key, 'detail', id] as const,
  };

  /** After a save: cache the saved document, refresh the lists (and `related` when asked). */
  function useAfterSave() {
    const queryClient = useQueryClient();
    return (record: TRecord) => {
      queryClient.setQueryData(keys.detail(record.id), record);
      void queryClient.invalidateQueries({ queryKey: keys.lists });
      if (config.relatedOnSave !== true) return;
      for (const queryKey of [...(config.related ?? []), DASHBOARD_WIDGETS_KEY]) {
        void queryClient.invalidateQueries({ queryKey });
      }
    };
  }

  /** After post / cancel: refresh this document type, the related data and the dashboard. */
  function useAfterAction() {
    const queryClient = useQueryClient();
    return async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.all }),
        queryClient.invalidateQueries({ queryKey: DASHBOARD_WIDGETS_KEY }),
        ...(config.related ?? []).map((queryKey) => queryClient.invalidateQueries({ queryKey })),
      ]);
    };
  }

  function useAction(action: 'post' | 'cancel', id: string) {
    const afterAction = useAfterAction();
    return useMutation({
      mutationFn: () => api.post(`${path}/${id}/${action}`, anyAnswer),
      onSuccess: afterAction,
    });
  }

  return {
    keys,

    /** One page of the list; the previous page stays visible while the next one loads. */
    useList(query: ListQueryParams) {
      return useQuery({
        queryKey: keys.list(query),
        queryFn: ({ signal }) => api.get(path, listSchema, { query, signal }),
        placeholderData: keepPreviousData,
      });
    },

    /** One document; pass `null` (malformed URL id) to request nothing. */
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

    /** Deletes a DRAFT. The caller navigates away (the record is gone). */
    useDelete(id: string) {
      const queryClient = useQueryClient();
      return useMutation({
        mutationFn: () => api.delete(`${path}/${id}`, anyAnswer),
        onSuccess: async () => {
          for (const queryKey of config.related ?? []) {
            void queryClient.invalidateQueries({ queryKey });
          }
          // Marked stale without a refetch now (the page still shows it until it navigates away);
          // opening it again asks the server, which answers "not found".
          await queryClient.invalidateQueries({ queryKey: keys.detail(id), refetchType: 'none' });
          await queryClient.invalidateQueries({ queryKey: keys.lists });
        },
      });
    },

    /** Posts a DRAFT: the number is assigned and stock moves (where the document moves stock). */
    usePost(id: string) {
      return useAction('post', id);
    },

    /** Cancels a posted document (stock reversed; refused when stock would go negative). */
    useCancel(id: string) {
      return useAction('cancel', id);
    },

    /** Downloads the Excel file of the current filters (the list query without paging). */
    useExport() {
      return useMutation({
        mutationFn: async (query: ListQueryParams) => {
          saveFile(await api.download(`${path}/export`, config.exportFileName, { query }));
        },
      });
    },
  };
}
