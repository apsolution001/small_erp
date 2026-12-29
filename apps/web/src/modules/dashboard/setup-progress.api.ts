import { SETUP_PROGRESS_ROUTE, setupProgressSchema } from '@erp/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/core/api/client';

/** Read again every time the dashboard opens: a step may have just been done on another screen. */
export function useSetupProgress() {
  return useQuery({
    queryKey: ['dashboard', 'setup-progress'] as const,
    queryFn: ({ signal }) => api.get(SETUP_PROGRESS_ROUTE, setupProgressSchema, { signal }),
    staleTime: 0,
    refetchOnMount: 'always',
  });
}
