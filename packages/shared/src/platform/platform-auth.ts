/**
 * Platform (Cipherverse master admin) login contract. A SEPARATE login from organization users
 * (owner decision 2026-12-15): its own user table, its own HTTP-only session cookie scoped to
 * `/api/platform`, its own routes. Platform users are created on the server with
 * `platform:create-user` (no sign-up) and must change the printed temporary password first.
 *
 *   POST /api/platform/auth/login            200 PlatformSession + cookie   401 invalid_credentials,
 *                                            429 account_locked, 403 account_disabled
 *   POST /api/platform/auth/logout           204, cookie cleared (also without a session)
 *   GET  /api/platform/auth/me               200 PlatformSession            401 unauthorized
 *   POST /api/platform/auth/change-password  200 PlatformSession            401 invalid_credentials
 *
 * Every other `/api/platform/*` route needs a platform session without a pending password change
 * (403 `password_change_required` otherwise).
 */
import { z } from 'zod';
import { changePasswordRequestSchema, loginRequestSchema } from '../auth/auth.js';

/** Base of every platform route, under `API_BASE_PATH` (`/api`). */
export const PLATFORM_BASE_PATH = '/platform';

export const PLATFORM_AUTH_ROUTES = {
  login: `${PLATFORM_BASE_PATH}/auth/login`,
  logout: `${PLATFORM_BASE_PATH}/auth/logout`,
  me: `${PLATFORM_BASE_PATH}/auth/me`,
  changePassword: `${PLATFORM_BASE_PATH}/auth/change-password`,
} as const;

/** Same rules as the organization login (email lower-cased, password not length-checked). */
export const platformLoginRequestSchema = loginRequestSchema;
export type PlatformLoginRequest = z.input<typeof platformLoginRequestSchema>;

/** Same password rules as organization users. */
export const platformChangePasswordRequestSchema = changePasswordRequestSchema;
export type PlatformChangePasswordRequest = z.input<typeof platformChangePasswordRequestSchema>;

export const platformSessionResponseSchema = z.object({
  user: z.object({
    id: z.uuid(),
    name: z.string(),
    email: z.string(),
    /** True until the temporary password from `platform:create-user` is changed. */
    mustChangePassword: z.boolean(),
  }),
  /** When this session ends (absolute; log in again after it). */
  expiresAt: z.iso.datetime({ offset: true }),
});
export type PlatformSessionResponse = z.infer<typeof platformSessionResponseSchema>;
