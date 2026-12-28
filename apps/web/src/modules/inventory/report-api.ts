/**
 * TanStack Query hooks of an inventory report (Stock Ledger, Stock on Hand, Low Stock): one paged,
 * filtered read and its Excel export, both under `['inventory', <report>]`. Every document that moves
 * stock (GRN, purchase return, opening stock, adjustment) refreshes the `['inventory']` prefix after
 * post / cancel, so the reports never show stock from before the action. Other users' postings show
 * when the user comes back to the tab (`refetchOnWindowFocus`; the app's default is off).
 *
 *   GET <path>?<filters>&page&pageSize&sort&dir   → useReport(query | null, select?)
 *   GET <path>/export?<filters>&sort&dir          → useExport()
 *
 * A refusal of the filters (`validation_failed`: "To" date before "From", an unknown item) is
 * shown with the field messages, not the generic "Some fields are not valid".
 */
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import type { z } from 'zod';
import type { ListQueryParams } from '@/components/data-table/list-state';
import { api } from '@/core/api/client';
import { saveFile } from '@/core/api/save-file';
import { withIssueMessages } from './inventory-errors';

export interface ReportApiConfig<TAnswer> {
  /** API path below `/api`, e.g. `/inventory/stock-on-hand`. */
  readonly path: string;
  /** Second query-key part, e.g. `stockOnHand`. */
  readonly name: string;
  /** The shared answer schema (`stockOnHandResponseSchema`). */
  readonly schema: z.ZodType<TAnswer>;
  /** File name of the Excel export when the server sends none. */
  readonly exportFileName: string;
}

export function createReportApi<TAnswer>(config: ReportApiConfig<TAnswer>) {
  const { path, schema } = config;
  const all = ['inventory', config.name] as const;
  const keys = {
    all,
    page: (query: ListQueryParams) => [...all, 'page', query] as const,
  };

  return {
    keys,

    /**
     * One page of the report; `null` requests nothing (a required filter is missing). The previous
     * page stays visible while the next one loads. `select` must be stable (module level).
     */
    useReport<TSelected = TAnswer>(
      query: ListQueryParams | null,
      select?: (answer: TAnswer) => TSelected,
    ) {
      return useQuery({
        queryKey: keys.page(query ?? {}),
        queryFn: async ({ signal }) => {
          try {
            return await api.get(path, schema, { query: query ?? {}, signal });
          } catch (error) {
            throw withIssueMessages(error);
          }
        },
        enabled: query !== null,
        placeholderData: keepPreviousData,
        refetchOnWindowFocus: true,
        select,
      });
    },

    /** Downloads the Excel file of the current filters (the report query without paging). */
    useExport() {
      return useMutation({
        mutationFn: async (query: ListQueryParams) => {
          try {
            saveFile(await api.download(`${path}/export`, config.exportFileName, { query }));
          } catch (error) {
            throw withIssueMessages(error);
          }
        },
      });
    },
  };
}
