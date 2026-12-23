/**
 * List state ⇄ URL (estate List & Dropdown rule): every list keeps its page, page size, search,
 * sort, status filter and extra filters in the URL (`?page=2&pageSize=100&q=steel&sort=name&dir=desc
 * &status=all`), so a list can be bookmarked, shared and restored with Back.
 *
 * Pure functions, unit-tested. Bad or unknown URL values fall back to their default one by one, so
 * a hand-edited URL never breaks the list. Defaults are left out of the URL to keep it short.
 */
import { activeFilterSchema, LIST_DEFAULT_PAGE_SIZE, type ActiveFilter } from '@erp/shared';

/** Page sizes offered by the pager (the API allows at most 200). */
export const PAGE_SIZE_OPTIONS = [50, 100, 200] as const;

export type SortDirection = 'asc' | 'desc';

/** What a list needs to read its URL: sortable column ids and its extra filters. */
export interface ListConfig<S extends string = string> {
  /** Columns the server can sort by (the list's shared `listQuerySchema([...])`). */
  readonly sortable: readonly S[];
  /** Extra filters and their allowed values, e.g. `{ itemType: ['RM', 'FG', 'SCRAP'] }`. */
  readonly filters?: Readonly<Record<string, readonly string[]>>;
}

export interface ListState<S extends string = string> {
  readonly page: number;
  readonly pageSize: number;
  readonly q: string;
  readonly sort: S | null;
  readonly dir: SortDirection;
  readonly status: ActiveFilter;
  /** Extra filter values by name; a missing key = not filtered. */
  readonly filters: Readonly<Record<string, string>>;
}

export const DEFAULT_STATUS: ActiveFilter = 'active';
const MAX_SEARCH_LENGTH = 100;
const BASE_KEYS = ['page', 'pageSize', 'q', 'sort', 'dir', 'status'] as const;

export function defaultListState<S extends string>(): ListState<S> {
  return {
    page: 1,
    pageSize: LIST_DEFAULT_PAGE_SIZE,
    q: '',
    sort: null,
    dir: 'asc',
    status: DEFAULT_STATUS,
    filters: {},
  };
}

function positiveInt(value: string | null): number | null {
  if (value === null || !/^\d{1,6}$/.test(value)) return null;
  const number = Number(value);
  return number >= 1 ? number : null;
}

function pickOne<T extends string>(value: string | null, allowed: readonly T[]): T | null {
  return value !== null && (allowed as readonly string[]).includes(value) ? (value as T) : null;
}

/** Reads the list state from the URL search params. */
export function parseListState<S extends string>(
  params: URLSearchParams,
  config: ListConfig<S>,
): ListState<S> {
  const defaults = defaultListState<S>();
  const pageSize = positiveInt(params.get('pageSize'));
  const sort = pickOne(params.get('sort'), config.sortable);
  const status = activeFilterSchema.safeParse(params.get('status'));
  const filters: Record<string, string> = {};
  for (const [name, allowed] of Object.entries(config.filters ?? {})) {
    const value = pickOne(params.get(name), allowed);
    if (value !== null) filters[name] = value;
  }
  return {
    page: positiveInt(params.get('page')) ?? defaults.page,
    pageSize:
      pageSize !== null && (PAGE_SIZE_OPTIONS as readonly number[]).includes(pageSize)
        ? pageSize
        : defaults.pageSize,
    q: (params.get('q') ?? '').trim().slice(0, MAX_SEARCH_LENGTH),
    sort,
    dir: sort !== null && params.get('dir') === 'desc' ? 'desc' : 'asc',
    status: status.success ? status.data : defaults.status,
    filters,
  };
}

/**
 * Writes the list state into search params, leaving defaults out. Params that are not part of the
 * list (from `base`) are kept.
 */
export function writeListState<S extends string>(
  state: ListState<S>,
  config: ListConfig<S>,
  base: URLSearchParams = new URLSearchParams(),
): URLSearchParams {
  const params = new URLSearchParams(base);
  for (const key of [...BASE_KEYS, ...Object.keys(config.filters ?? {})]) params.delete(key);

  if (state.page > 1) params.set('page', String(state.page));
  if (state.pageSize !== LIST_DEFAULT_PAGE_SIZE) params.set('pageSize', String(state.pageSize));
  if (state.q !== '') params.set('q', state.q);
  if (state.sort !== null) {
    params.set('sort', state.sort);
    if (state.dir === 'desc') params.set('dir', 'desc');
  }
  if (state.status !== DEFAULT_STATUS) params.set('status', state.status);
  for (const [name, value] of Object.entries(state.filters)) {
    if (value !== '' && config.filters?.[name] !== undefined) params.set(name, value);
  }
  return params;
}

export type ListChange<S extends string> = Partial<Omit<ListState<S>, 'filters'>> & {
  /** Set a filter value; `null` clears it. */
  readonly filters?: Readonly<Record<string, string | null>>;
};

/**
 * Applies a change. Any change other than the page itself (search, sort, status, filters, page
 * size) goes back to page 1, because the old page number means nothing for the new result.
 */
export function applyListChange<S extends string>(
  state: ListState<S>,
  change: ListChange<S>,
): ListState<S> {
  const merged: Record<string, string | null> = { ...state.filters, ...change.filters };
  const filters: Record<string, string> = {};
  for (const [name, value] of Object.entries(merged)) {
    if (value !== null && value !== '') filters[name] = value;
  }
  const next: ListState<S> = {
    ...state,
    ...change,
    q: (change.q ?? state.q).trim().slice(0, MAX_SEARCH_LENGTH),
    filters,
  };
  const resetsPage = Object.keys(change).some((key) => key !== 'page');
  return resetsPage && change.page === undefined ? { ...next, page: 1 } : next;
}

/** Header click: not sorted → ascending → descending → not sorted. */
export function nextSort<S extends string>(
  state: Pick<ListState<S>, 'sort' | 'dir'>,
  column: S,
): { sort: S | null; dir: SortDirection } {
  if (state.sort !== column) return { sort: column, dir: 'asc' };
  if (state.dir === 'asc') return { sort: column, dir: 'desc' };
  return { sort: null, dir: 'asc' };
}

/** True when search, status or a filter narrows the list (an empty list then means "no match"). */
export function isFiltered(state: ListState): boolean {
  return state.q !== '' || state.status !== DEFAULT_STATUS || Object.keys(state.filters).length > 0;
}

export type ListQueryParams = Record<string, string | number | undefined>;

/**
 * The API query of a list (`GET /api/<feature>?…`). Without paging for the Excel export, which takes
 * the same filters but returns every matching row.
 */
export function toListQuery(state: ListState, options: { paging?: boolean } = {}): ListQueryParams {
  const query: ListQueryParams = {
    q: state.q === '' ? undefined : state.q,
    sort: state.sort ?? undefined,
    dir: state.sort === null ? undefined : state.dir,
    status: state.status,
    ...state.filters,
  };
  if (options.paging !== false) {
    query.page = state.page;
    query.pageSize = state.pageSize;
  }
  return query;
}

/** Number of pages for `total` rows (at least 1, so the pager always reads "Page 1 of 1"). */
export function pageCount(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(total / pageSize));
}
