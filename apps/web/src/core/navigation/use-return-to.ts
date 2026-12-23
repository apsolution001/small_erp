import { useCallback } from 'react';
import { useLocation, useSearchParams } from 'react-router';
import { readReturnTo, setReturnTo, withReturnTo } from './return-to';

/**
 * React side of `return-to.ts`.
 *
 * Opening page (e.g. a lead's View page):
 *   const linkBack = useLinkWithReturnTo();
 *   <Link to={linkBack(contactPaths.createFor('LEAD', lead.id))}>Add contact person</Link>
 *
 * Opened form: `form.FormActions` sends Cancel to `returnTo` on its own; after a successful save:
 *   const returnTo = useReturnToParam();
 *   await navigate(returnTo ?? paths.view(saved.id), { replace: true });
 * (`replace`, so browser Back from the returned-to page does not reopen the form.)
 */

/** The validated `?returnTo=` of the current page, or `null` (missing or not a path of this app). */
export function useReturnToParam(): string | null {
  const [params] = useSearchParams();
  return readReturnTo(params);
}

/** Where to go back to: the current page's valid `?returnTo=`, else `fallback`. */
export function useReturnTo(fallback: string): string {
  return useReturnToParam() ?? fallback;
}

/** Builds links to another feature's page that return to the current page (path + search). */
export function useLinkWithReturnTo(): (path: string) => string {
  const { pathname, search } = useLocation();
  return useCallback(
    (path: string) => withReturnTo(path, { pathname, search }),
    [pathname, search],
  );
}

/**
 * Passes the current page's own `returnTo` on to a next page of the same flow (a View page's
 * Edit link), so that form still returns to where the flow began. No `returnTo` → `path` as is.
 */
export function useForwardReturnTo(): (path: string) => string {
  const returnTo = useReturnToParam();
  return useCallback((path: string) => setReturnTo(path, returnTo), [returnTo]);
}
