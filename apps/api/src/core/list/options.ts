/**
 * Dropdown options (estate List & Dropdown rule): ACTIVE records only, searched on the server,
 * capped at `OPTIONS_LIMIT` (50) with `truncated` when more match, and `include=<id>` adds one
 * saved record even when it is inactive, so an edit form still shows the saved value's name.
 *
 *   return optionsPage(query, {
 *     search: (limit) => …active rows matching query.q, ordered, at most `limit`…,
 *     byId: (id) => …the row with this id in this company (any status), or null…,
 *   });
 */
import { OPTIONS_LIMIT, type Option, type OptionsResponse } from '@erp/shared';

export interface OptionsFetchers {
  /** Active rows matching the search, in display order, at most `limit`. */
  search: (limit: number) => Promise<Option[]>;
  /** One row of the tenant by id, whatever its status; null when not found. */
  byId: (id: string) => Promise<Option | null>;
}

export async function optionsPage(
  query: { include?: string | undefined },
  fetch: OptionsFetchers,
): Promise<OptionsResponse> {
  const found = await fetch.search(OPTIONS_LIMIT + 1);
  const truncated = found.length > OPTIONS_LIMIT;
  const items = found.slice(0, OPTIONS_LIMIT);
  const { include } = query;
  if (include !== undefined && !items.some((item) => item.id === include)) {
    const saved = await fetch.byId(include);
    if (saved) items.unshift(saved);
  }
  return { items, truncated };
}
