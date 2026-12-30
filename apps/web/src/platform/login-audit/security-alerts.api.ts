/** Security alerts of today: query hook and the links into the login audit. */
import { useQuery } from '@tanstack/react-query';
import { platformApi } from '../platform.api';
import { PLATFORM_PATHS } from '../platform-paths';
import { platformKeys } from '../platform-queries';

const ALERTS_REFRESH_MS = 60_000;

export function useSecurityAlerts() {
  return useQuery({
    queryKey: platformKeys.securityAlerts,
    queryFn: ({ signal }) => platformApi.securityAlerts(signal),
    refetchInterval: ALERTS_REFRESH_MS,
  });
}

/** The login audit of one day, filtered (`ip`, `search`, `result`). */
export function loginAuditOn(day: string, filters: Readonly<Record<string, string>>): string {
  const params = new URLSearchParams({ from: day, to: day, ...filters });
  return `${PLATFORM_PATHS.loginAudit}?${params.toString()}`;
}
