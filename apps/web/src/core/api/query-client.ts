/**
 * The app's QueryClient. Client errors (4xx: validation, not found, insufficient stock) are never
 * retried; network and server errors retry twice.
 */
import { QueryClient } from '@tanstack/react-query';
import { isApiError } from './api-error';

export function createQueryClient(): QueryClient {
  return new QueryClient({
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
