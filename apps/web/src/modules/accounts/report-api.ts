/**
 * TanStack Query hooks of an accounts report (Party Ledger, Outstanding, GST & TDS summary): one
 * filtered read and its Excel export, under `['accounts', <report>]`. Posting or cancelling a payment
 * (and a purchase bill) refreshes the `['accounts']` prefix, so a report never shows money from
 * before the action.
 *
 *   GET <path>?<filters>   → useReport(query | null)   (`null` = a required filter is missing)
 *   GET <path>/export?…    → useExport()
 *
 * A refusal of the filters (`validation_failed`: "To" before "From", an unknown party) is shown with
 * the field messages, not the generic "Some fields are not valid" (`withIssueMessages`).
 */
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import type { z } from 'zod';
import type { ListQueryParams } from '@/components/data-table/list-state';
import { api } from '@/core/api/client';
import { saveFile } from '@/core/api/save-file';
import { withIssueMessages } from '@/modules/inventory/inventory-errors';

export interface AccountsReportConfig<TAnswer> {
  /** API path below `/api`, e.g. `/accounts/ledger`. */
  readonly path: string;
  /** Second query-key part, e.g. `ledger`. */
  readonly name: string;
  readonly schema: z.ZodType<TAnswer>;
  /** File name of the Excel export when the server sends none. */
  readonly exportFileName: string;
}

/** Every accounts query starts with this key (payments refresh it after post / cancel). */
export const ACCOUNTS_KEY = ['accounts'] as const;

export function createAccountsReportApi<TAnswer>(config: AccountsReportConfig<TAnswer>) {
  const { path, schema } = config;
  const all = [...ACCOUNTS_KEY, config.name] as const;
  const keys = {
    all,
    page: (query: ListQueryParams) => [...all, 'page', query] as const,
  };

  return {
    keys,

    /** The report for `query`; `null` requests nothing. The previous answer stays while loading. */
    useReport(query: ListQueryParams | null) {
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
      });
    },

    /** Downloads the Excel file of the current filters. */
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
