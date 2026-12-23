/**
 * CRM work lists (leads, follow-ups) on top of the shared DataTable list state. Pure, unit-tested.
 *
 * Two gaps of `components/data-table/list-state.ts` are closed here for these lists:
 *
 * 1. `toListQuery` always sends the master `status=active|inactive|all` filter. CRM lists use
 *    `pageQuerySchema` (no active filter) and their `status` is the record's own status
 *    (`?status=NEW`), so the master value must never reach the API: it would be rejected.
 * 2. `ListConfig.filters` only accepts filters with a fixed set of values. A user, lead or customer
 *    id and a date cannot be listed up front, so those filters live in the URL next to the list
 *    state (`readUrlFilters` / `writeUrlFilters`), checked one by one like the list state is.
 */
import { z } from 'zod';
import {
  toListQuery,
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
 * The API query of a CRM list: the list state without the master active filter, plus the URL
 * filters and any fixed filter of the screen (e.g. `leadId` on a lead's page). Without paging for
 * the Excel export.
 */
export function toWorkListQuery(
  state: ListState,
  extra: Readonly<Record<string, string | undefined>> = {},
  options: { paging?: boolean } = {},
): ListQueryParams {
  const result: ListQueryParams = { ...toListQuery(state, options) };
  // `status` is the record status filter (`?status=NEW`, from `state.filters`), never the master one.
  delete result.status;
  if (state.filters.status !== undefined) result.status = state.filters.status;
  for (const [name, value] of Object.entries(extra)) {
    if (value !== undefined && value !== '') result[name] = value;
  }
  return result;
}
