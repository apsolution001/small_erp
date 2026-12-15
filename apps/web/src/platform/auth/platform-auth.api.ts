/**
 * Platform login mutations. Each successful answer is the new session, written straight into the
 * platform session cache, so the guards react without another request.
 */
import type { PlatformChangePasswordRequest, PlatformLoginRequest } from '@erp/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { platformApi } from '../platform.api';
import { PLATFORM_PATHS } from '../platform-paths';
import { replacePlatformSession, updatePlatformSession } from './platform-session';

export function usePlatformLogin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: PlatformLoginRequest) => platformApi.login(body),
    onSuccess: (session) => {
      replacePlatformSession(queryClient, session);
    },
  });
}

export function usePlatformChangePassword() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: PlatformChangePasswordRequest) => platformApi.changePassword(body),
    // A session that ended meanwhile (`unauthorized`) is handled area-wide.
    onSuccess: (session) => {
      updatePlatformSession(queryClient, session);
    },
  });
}

/**
 * Logs out, empties the platform cache and opens `/platform/login`. The session is set to `null`
 * before navigating, so the guest-only login page does not bounce back; `flushSync` renders it at
 * once, before the protected page could redirect to `/platform/login?next=…` on its own.
 */
export function usePlatformLogout() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return useMutation({
    mutationFn: () => platformApi.logout(),
    onSuccess: async () => {
      replacePlatformSession(queryClient, null);
      await navigate(PLATFORM_PATHS.login, { replace: true, flushSync: true });
    },
  });
}
