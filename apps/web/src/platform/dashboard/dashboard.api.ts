/** Dashboard numbers of the master admin area (`GET /api/platform/dashboard`). */
import { useQuery } from '@tanstack/react-query';
import { platformApi } from '../platform.api';
import { ONLINE_REFRESH_MS, platformKeys } from '../platform-queries';

export function usePlatformDashboard() {
  return useQuery({
    queryKey: platformKeys.dashboard,
    queryFn: ({ signal }) => platformApi.dashboard(signal),
    refetchInterval: ONLINE_REFRESH_MS,
  });
}
