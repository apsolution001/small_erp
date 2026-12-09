import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import {
  readUrlFilters,
  writeUrlFilters,
  type UrlFilterSpec,
  type UrlFilterValues,
} from './work-list';

export interface UrlFilters<K extends string> {
  readonly values: UrlFilterValues<K>;
  /** Sets filters in the URL (`null` clears one) and goes back to page 1. */
  readonly set: (changes: Partial<Record<K, string | null>>) => void;
}

/**
 * Filters whose values cannot be listed up front (a user id, a date), kept in the URL next to the
 * list state of `useListState` (which keeps params it does not own). `spec` must be a module-level
 * constant:
 *
 *   const LEAD_URL_FILTERS = { assignedToId: isUuid };
 *   const urlFilters = useUrlFilters(LEAD_URL_FILTERS);
 */
export function useUrlFilters<K extends string>(spec: UrlFilterSpec<K>): UrlFilters<K> {
  const [params, setParams] = useSearchParams();
  const values = useMemo(() => readUrlFilters(params, spec), [params, spec]);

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

  return useMemo(() => ({ values, set }), [values, set]);
}
