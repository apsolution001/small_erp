/**
 * Login system mutations. Each successful answer is the new session, written straight into the
 * session cache, so the route guards react without another request.
 */
import {
  AUTH_ROUTES,
  sessionResponseSchema,
  type ChangePasswordRequest,
  type LoginRequest,
  type SignupRequest,
} from '@erp/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { z } from 'zod';
import { isApiError } from '../api/api-error';
import { api } from '../api/client';
import { AUTH_PATHS } from './auth-redirects';
import { replaceSession, updateSession } from './session.api';

export function useLogin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: LoginRequest) => api.post(AUTH_ROUTES.login, sessionResponseSchema, body),
    onSuccess: (session) => {
      replaceSession(queryClient, session);
    },
  });
}

export function useSignup() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: SignupRequest) => api.post(AUTH_ROUTES.signup, sessionResponseSchema, body),
    onSuccess: (session) => {
      replaceSession(queryClient, session);
    },
  });
}

export function useChangePassword() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ChangePasswordRequest) =>
      api.post(AUTH_ROUTES.changePassword, sessionResponseSchema, body),
    onSuccess: (session) => {
      updateSession(queryClient, session);
    },
    onError: (error) => {
      // The session ended meanwhile: mark it logged out so the guard sends the user to login.
      if (isApiError(error) && error.code === 'unauthorized') updateSession(queryClient, null);
    },
  });
}

async function logout(): Promise<void> {
  try {
    await api.post(AUTH_ROUTES.logout, z.undefined());
  } catch (error) {
    // 401: the session had already ended, which is what logging out wants.
    if (isApiError(error) && error.status === 401) return;
    throw error;
  }
}

/**
 * Logs out, empties the cache and opens `/login`. The session is set to `null` before navigating,
 * so the login page (guest-only) does not bounce back; `flushSync` renders the login page at once,
 * before the protected page could redirect to `/login?next=…` on its own.
 */
export function useLogout() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return useMutation({
    mutationFn: logout,
    onSuccess: async () => {
      replaceSession(queryClient, null);
      await navigate(AUTH_PATHS.login, { replace: true, flushSync: true });
    },
  });
}
