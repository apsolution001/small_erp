import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import type { ListConfig, ListQueryParams } from '@/components/data-table/list-state';
import { useListState, type ListController } from '@/components/data-table/use-list-state';
import {
  readUrlFilters,
  toDocumentListQuery,
  writeUrlFilters,
  type UrlFilterSpec,
  type UrlFilterValues,
} from './document-list';

export interface UrlFilters<K extends string> {
  readonly values: UrlFilterValues<K>;
  /** Sets filters in the URL (`null` clears one) and goes back to page 1. */
  readonly set: (changes: Partial<Record<K, string | null>>) => void;
}

export interface DocumentListController<S extends string, K extends string> {
  /** For `DataTable` (`list={…}`) and the status filter. */
  readonly list: ListController<S>;
  /** Party / warehouse / date-range filters kept in the URL. */
  readonly urlFilters: UrlFilters<K>;
  /** The API query of the current page (`<feature>Api.useList(query)`). */
  readonly query: ListQueryParams;
  /** The same filters without paging, for the Excel export. */
  readonly exportQuery: ListQueryParams;
}

/**
 * List state of a document list: page, search, sort and the document status from the URL
 * (`useListState`), plus URL filters whose values cannot be listed up front. `config` and
 * `urlFilterSpec` must be module-level constants (they are hook dependencies):
 *
 *   const PO_LIST = documentListConfig(purchaseOrderListQuerySchema);
 *   const PO_URL_FILTERS = { supplierId: isUuid, ...DATE_RANGE_FILTERS };
 *   const { list, urlFilters, query, exportQuery } = useDocumentList(PO_LIST, PO_URL_FILTERS);
 *   const rows = purchaseOrderApi.useList(query);
 */
export function useDocumentList<S extends string, K extends string>(
  config: ListConfig<S>,
  urlFilterSpec: UrlFilterSpec<K>,
): DocumentListController<S, K> {
  const list = useListState(config);
  const [params, setParams] = useSearchParams();
  const values = useMemo(() => readUrlFilters(params, urlFilterSpec), [params, urlFilterSpec]);

  const set = useCallback(
    (changes: Partial<Record<K, string | null>>) => {
      const known: Record<string, string | null> = {};
      for (const [name, value] of Object.entries(changes) as [K, string | null | undefined][]) {
        if (value !== undefined) known[name] = value;
      }
      setParams((current) => writeUrlFilters(current, known));
    },
    [setParams],
  );
  const urlFilters = useMemo(() => ({ values, set }), [values, set]);

  const query = useMemo(() => toDocumentListQuery(list.state, values), [list.state, values]);
  const exportQuery = useMemo(
    () => toDocumentListQuery(list.state, values, { paging: false }),
    [list.state, values],
  );

  return { list, urlFilters, query, exportQuery };
}
