import { healthResponseSchema } from '@erp/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client';

export const healthQueryKey = ['system', 'health'] as const;

/** Live API status (API, database, Redis), refreshed every 30 seconds. */
export function useHealth() {
  return useQuery({
    queryKey: healthQueryKey,
    queryFn: ({ signal }) => api.get('/health', healthResponseSchema, { signal }),
    refetchInterval: 30_000,
    retry: false,
  });
}
