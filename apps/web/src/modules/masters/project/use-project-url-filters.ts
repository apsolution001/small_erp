import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { readUrlFilters, writeUrlFilters } from '@/components/document/document-list';
import type { UrlFilters } from '@/components/document/use-document-list';
import { PROJECT_URL_FILTERS, type ProjectUrlFilter } from './project.api';

/**
 * The customer / owner filters of the project list (`?customerId=…&ownerId=…`): values that
 * cannot be listed up front, kept in the URL next to the list state. A malformed id is ignored;
 * setting a filter goes back to page 1.
 */
export function useProjectUrlFilters(): UrlFilters<ProjectUrlFilter> {
  const [params, setParams] = useSearchParams();
  const values = useMemo(() => readUrlFilters(params, PROJECT_URL_FILTERS), [params]);
  const set = useCallback(
    (changes: Partial<Record<ProjectUrlFilter, string | null>>) => {
      const known: Record<string, string | null> = {};
      const entries = Object.entries(changes) as [ProjectUrlFilter, string | null | undefined][];
      for (const [name, value] of entries) {
        if (value !== undefined) known[name] = value;
      }
      setParams((current) => writeUrlFilters(current, known));
    },
    [setParams],
  );
  return useMemo(() => ({ values, set }), [values, set]);
}
