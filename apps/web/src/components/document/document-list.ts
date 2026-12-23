/**
 * List state of document lists (PO, GRN, bills, returns, opening stock, adjustments) on top of the
 * shared DataTable list state. Pure, unit-tested; the hook is `use-document-list.ts`.
 *
 * Documents differ from masters in two ways, both handled here:
 *
 * 1. No Active / Inactive filter: a document list uses `documentListQuerySchema` (paging, search,
 *    sort, date range) and its `status` is the document's own status (`?status=DRAFT`). The master
 *    `status=active|inactive|all` of `toListQuery` must never reach the API, which would reject it.
 *    The document status is a fixed-value filter of the list config (`filters: { status: [...] }`).
 * 2. Filters whose values cannot be listed up front, a party or warehouse id and the date range,
 *    live in the URL next to the list state (`readUrlFilters` / `writeUrlFilters`), checked one by
 *    one: a malformed value is ignored, never sent.
 */
import { z } from 'zod';
import {
  toListQuery,
  type ListConfig,
  type ListQueryParams,
  type ListState,
} from '@/components/data-table/list-state';

/** A URL filter's check: an unknown or malformed value is ignored (not filtered). */
export type UrlFilterCheck = (value: string) => boolean;
export type UrlFilterSpec<K extends string> = Readonly<Record<K, UrlFilterCheck>>;
export type UrlFilterValues<K extends string> = Partial<Record<K, string>>;

const uuidSchema = z.uuid();
const isoDateSchema = z.iso.date();

export const isUuid: UrlFilterCheck = (value) => uuidSchema.safeParse(value).success;
export const isIsoDate: UrlFilterCheck = (value) => isoDateSchema.safeParse(value).success;

/** The date range every document list offers (`documentListQuerySchema`). */
export const DATE_RANGE_FILTERS = { dateFrom: isIsoDate, dateTo: isIsoDate } as const;

/** The URL filters that pass their check; the rest are left out. */
export function readUrlFilters<K extends string>(
  params: URLSearchParams,
  spec: UrlFilterSpec<K>,
): UrlFilterValues<K> {
  const values: UrlFilterValues<K> = {};
  for (const name of Object.keys(spec) as K[]) {
    const value = params.get(name);
    if (value !== null && spec[name](value)) values[name] = value;
  }
  return values;
}

/**
 * Applies filter changes to the URL (`null` or `''` clears one). Other params are kept, except the
 * page: a new filter means a new result, so the list goes back to page 1.
 */
export function writeUrlFilters(
  current: URLSearchParams,
  changes: Readonly<Record<string, string | null>>,
): URLSearchParams {
  const params = new URLSearchParams(current);
  for (const [name, value] of Object.entries(changes)) {
    if (value === null || value === '') params.delete(name);
    else params.set(name, value);
  }
  params.delete('page');
  return params;
}

/**
 * The list config of a document list: its sortable columns and its status values, both from the
 * shared list query schema so they match the API:
 *
 *   const PO_LIST = documentListConfig(purchaseOrderListQuerySchema);
 */
export function documentListConfig<S extends string>(schema: {
  shape: {
    sort: { unwrap: () => { options: readonly S[] } };
    status: { unwrap: () => { options: readonly string[] } };
  };
}): ListConfig<S> {
  return {
    sortable: schema.shape.sort.unwrap().options,
    filters: { status: schema.shape.status.unwrap().options },
  };
}

/**
 * The API query of a document list: the list state without the master active filter, the
 * document status (from the list filters), the URL filters and any fixed filter of the screen.
 * Without paging for the Excel export.
 */
export function toDocumentListQuery(
  state: ListState,
  urlFilters: Readonly<Record<string, string | undefined>> = {},
  options: { paging?: boolean } = {},
): ListQueryParams {
  const result: ListQueryParams = { ...toListQuery(state, options) };
  // `status` here is the document status (`?status=DRAFT`), never the master active filter.
  delete result.status;
  if (state.filters.status !== undefined) result.status = state.filters.status;
  for (const [name, value] of Object.entries(urlFilters)) {
    if (value !== undefined && value !== '') result[name] = value;
  }
  return result;
}
