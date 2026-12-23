/**
 * Calls a hook that needs only the query cache (a mutation hook of a `<feature>.api.ts`) without a
 * browser. A mutation started from the result runs as in the app, including its cache refresh.
 * Test-only: imported by `*.test.tsx` files, never by the app.
 */
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';

export function callHook<T>(client: QueryClient, useHook: () => T): T {
  const results: T[] = [];
  const Probe = () => {
    results.push(useHook());
    return null;
  };
  renderToString(createElement(QueryClientProvider, { client }, createElement(Probe)));
  const [result] = results;
  if (result === undefined) throw new Error('The hook was not called.');
  return result;
}

/** True once a cached query was marked to be fetched again. */
export function isStale(client: QueryClient, queryKey: readonly unknown[]): boolean {
  const state = client.getQueryState(queryKey);
  if (state === undefined) throw new Error(`Not in the cache: ${JSON.stringify(queryKey)}`);
  return state.isInvalidated;
}
