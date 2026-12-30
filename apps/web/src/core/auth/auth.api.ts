/**
 * Login system mutations. Each successful answer is the new session, written straight into the
 * session cache, so the route guards react without another request.
 */
import {
  AUTH_ROUTES,
  PASSWORD_RESET_ROUTES,
  passwordResetStartedSchema,
  passwordResetVerifiedSchema,
  sessionResponseSchema,
  type ChangePasswordRequest,
  SIGNUP_ROUTES,
  signupStartedSchema,
  signupVerifiedSchema,
  type LoginRequest,
  type PasswordResetCompleteInput,
  type PasswordResetStartInput,
  type PasswordResetVerifyInput,
  type SignupCompleteInput,
  type SignupStartInput,
  type SignupVerifyInput,
} from '@erp/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { z } from 'zod';
import { isApiError } from '../api/api-error';
import { api } from '../api/client';
import { AUTH_PATHS } from './auth-redirects';
import { replaceSession, updateSession } from './session.api';
import { clearSignupProgress } from './signup-progress';

export function useLogin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: LoginRequest) => api.post(AUTH_ROUTES.login, sessionResponseSchema, body),
    onSuccess: (session) => {
      replaceSession(queryClient, session);
    },
  });
}

/** Step 1. `gcTime: 0`: the request holds the password, so it leaves the cache with the step. */
export function useSignupStart() {
  return useMutation({
    mutationFn: (body: SignupStartInput) =>
      api.post(SIGNUP_ROUTES.start, signupStartedSchema, body),
    gcTime: 0,
  });
}

export function useSignupResend() {
  return useMutation({
    mutationFn: (token: string) => api.post(SIGNUP_ROUTES.resend, signupStartedSchema, { token }),
  });
}

export function useSignupVerify() {
  return useMutation({
    mutationFn: (body: SignupVerifyInput) =>
      api.post(SIGNUP_ROUTES.verify, signupVerifiedSchema, body),
  });
}

/** The last step: the organization is created and the answer is the new session. */
export function useSignupComplete() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: SignupCompleteInput) =>
      api.post(SIGNUP_ROUTES.complete, sessionResponseSchema, body),
    onSuccess: (session) => {
      clearSignupProgress();
      replaceSession(queryClient, session);
    },
  });
}

export function usePasswordResetStart() {
  return useMutation({
    mutationFn: (body: PasswordResetStartInput) =>
      api.post(PASSWORD_RESET_ROUTES.start, passwordResetStartedSchema, body),
  });
}

export function usePasswordResetResend() {
  return useMutation({
    mutationFn: (token: string) =>
      api.post(PASSWORD_RESET_ROUTES.resend, passwordResetStartedSchema, { token }),
  });
}

export function usePasswordResetVerify() {
  return useMutation({
    mutationFn: (body: PasswordResetVerifyInput) =>
      api.post(PASSWORD_RESET_ROUTES.verify, passwordResetVerifiedSchema, body),
  });
}

/** No session comes back: the user logs in next. `gcTime: 0`: the request holds the password. */
export function usePasswordResetComplete() {
  return useMutation({
    mutationFn: (body: PasswordResetCompleteInput) =>
      api.post(PASSWORD_RESET_ROUTES.complete, z.undefined(), body),
    gcTime: 0,
  });
}

export function useChangePassword() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ChangePasswordRequest) =>
      api.post(AUTH_ROUTES.changePassword, sessionResponseSchema, body),
    // A session that ended meanwhile (`unauthorized`) is handled app-wide (`session-sync.ts`).
    onSuccess: (session) => {
      updateSession(queryClient, session);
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
