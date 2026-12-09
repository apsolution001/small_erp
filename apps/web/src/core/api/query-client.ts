/**
 * The app's QueryClient. Client errors (4xx: validation, not found, insufficient stock) are never
 * retried; network and server errors retry twice.
 *
 * `onError` sees every failed query and mutation (TanStack's query + mutation cache callbacks), on
 * top of the per-hook handlers. The login system uses it for app-wide reactions to auth errors
 * (`core/auth/session-sync.ts`); this file stays free of auth knowledge.
 */
import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { isApiError } from './api-error';

export interface QueryClientOptions {
  onError?: (error: unknown) => void;
}

export function createQueryClient(options: QueryClientOptions = {}): QueryClient {
  const onError = (error: unknown) => {
    options.onError?.(error);
  };
  return new QueryClient({
    queryCache: new QueryCache({ onError }),
    mutationCache: new MutationCache({ onError }),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        refetchOnWindowFocus: false,
        retry: (failureCount, error) =>
          !(isApiError(error) && error.isClientError) && failureCount < 2,
      },
      mutations: { retry: false },
    },
  });
}
