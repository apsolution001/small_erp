/**
 * Paged lists (estate List & Dropdown rule): the server searches, filters, sorts and pages.
 *
 * A repo describes its columns once and keeps writing its own SELECT (joins included):
 *
 *   const spec = listSpec({
 *     search: [uoms.code, uoms.name],               // each needs a trigram GIN index
 *     sort: { code: uoms.code, name: sql`lower(${uoms.name})` },
 *     defaultSort: 'code',
 *     id: uoms.id,
 *     isActive: uoms.isActive,
 *   });
 *   const where = listWhere(spec, query, eq(uoms.companyId, t.companyId));
 *   return listPage(query, {
 *     rows: (limit, offset) => t.tx.select(…).from(uoms).where(where)
 *       .orderBy(...listOrderBy(spec, query)).limit(limit).offset(offset),
 *     count: () => t.tx.$count(uoms, where),
 *   });
 *
 * - search: every word must match one of the columns (ILIKE '%word%', wildcards escaped);
 * - status: `active` (default) | `inactive` | `all`;
 * - sort: only the columns the contract whitelists, then `id` as the unique tie-break, so pages
 *   never repeat or skip a row;
 * - paging: `page` / `pageSize` from the shared `listQuerySchema` (default 50, max 200).
 */
import type { ActiveFilter } from '@erp/shared';
import { and, asc, desc, eq, ilike, or, type AnyColumn, type SQL } from 'drizzle-orm';

export interface ListSpec<S extends string> {
  search: readonly AnyColumn[];
  sort: Readonly<Record<S, AnyColumn | SQL>>;
  defaultSort: S;
  /** Unique column (the primary key): the final sort tie-break. */
  id: AnyColumn;
  /** The active flag, or null when the list has no active/inactive status. */
  isActive: AnyColumn | null;
}

/** Parsed shared list query (`listQuerySchema(...)` output). */
export interface ListQuery<S extends string> {
  page: number;
  pageSize: number;
  q?: string | undefined;
  sort?: S | undefined;
  dir: 'asc' | 'desc';
  status: ActiveFilter;
}

export interface ListPage<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

/** Search words taken from `q` (more are ignored, so a pasted paragraph stays cheap). */
const MAX_SEARCH_WORDS = 5;

/** Identity helper that keeps the sort keys typed. */
export function listSpec<S extends string>(spec: ListSpec<S>): ListSpec<S> {
  return spec;
}

/** Escapes `%`, `_` and `\` so user text matches literally inside ILIKE. */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/** Every search word must match at least one of the columns. */
export function searchCondition(
  columns: readonly AnyColumn[],
  q: string | undefined,
): SQL | undefined {
  const words = (q ?? '').trim().split(/\s+/).filter(Boolean).slice(0, MAX_SEARCH_WORDS);
  if (words.length === 0 || columns.length === 0) return undefined;
  return and(
    ...words.map((word) => or(...columns.map((column) => ilike(column, `%${escapeLike(word)}%`)))),
  );
}

export function statusCondition(isActive: AnyColumn | null, status: ActiveFilter): SQL | undefined {
  if (isActive === null || status === 'all') return undefined;
  return eq(isActive, status === 'active');
}

/** Company scope + search + status, combined. */
export function listWhere<S extends string>(
  spec: ListSpec<S>,
  query: Pick<ListQuery<S>, 'q' | 'status'>,
  ...scope: (SQL | undefined)[]
): SQL | undefined {
  return and(
    ...scope,
    searchCondition(spec.search, query.q),
    statusCondition(spec.isActive, query.status),
  );
}

/** The whitelisted sort column (or the default), then `id` in the same direction. */
export function listOrderBy<S extends string>(
  spec: ListSpec<S>,
  query: Pick<ListQuery<S>, 'sort' | 'dir'>,
): SQL[] {
  const direction = query.dir === 'desc' ? desc : asc;
  const column = spec.sort[query.sort ?? spec.defaultSort];
  return [direction(column), direction(spec.id)];
}

export interface ListFetchers<T> {
  rows: (limit: number, offset: number) => Promise<T[]>;
  count: () => Promise<number>;
}

/** Runs the page and the count, and shapes the contract answer. */
export async function listPage<T>(
  query: Pick<ListQuery<string>, 'page' | 'pageSize'>,
  fetch: ListFetchers<T>,
): Promise<ListPage<T>> {
  const offset = (query.page - 1) * query.pageSize;
  const items = await fetch.rows(query.pageSize, offset);
  const total = await fetch.count();
  return { items, total, page: query.page, pageSize: query.pageSize };
}

/** Rows fetched per round trip when every page is needed (exports). */
export const EXPORT_BATCH_SIZE = 1000;

/** Every row of the current filters, in list order, fetched in batches (exports). */
export async function allRows<T>(
  rows: (limit: number, offset: number) => Promise<T[]>,
): Promise<T[]> {
  const all: T[] = [];
  for (let offset = 0; ; offset += EXPORT_BATCH_SIZE) {
    const batch = await rows(EXPORT_BATCH_SIZE, offset);
    all.push(...batch);
    if (batch.length < EXPORT_BATCH_SIZE) return all;
  }
}
