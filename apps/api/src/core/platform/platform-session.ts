/**
 * The platform session cookie and token (pure, no IO).
 *
 * Why not a second Better Auth instance: Better Auth's user model is bound to our organization
 * `user` table (company_id, role_id are required fields), and a second instance would need its own
 * four tables, adapter mapping and secret handling for what is three routes and a handful of team
 * members. A small own session store is simpler to reason about and leaves the organization login
 * completely untouched. It reuses the same password hashing (core/auth/password.ts) and the same
 * per-email lockout (core/auth/login-throttle.ts, keys namespaced `platform:`).
 *
 * - Token: 32 random bytes (CSPRNG), base64url (43 characters). Only its SHA-256 is stored
 *   (`platform_sessions.token_hash`); a database leak does not hand out live sessions.
 * - Cookie: HTTP-only, `SameSite=Strict`, `Path=/api/platform` (the browser never sends it to the
 *   organization API, and the organization cookie path does not matter here), `Secure` + the
 *   `__Secure-` name prefix in production. Max-Age = the session's absolute lifetime.
 * - Lifetime: PLATFORM_SESSION_TTL_MS (12 hours), absolute, no sliding: a platform session holds
 *   the keys to every organization's billing, so it ends after a working day.
 */
import { createHash, randomBytes } from 'node:crypto';
import { API_BASE_PATH, PLATFORM_BASE_PATH } from '@erp/shared';

export const PLATFORM_COOKIE_BASE_NAME = 'small-erp-platform.session';
export const PLATFORM_COOKIE_PATH = `${API_BASE_PATH}${PLATFORM_BASE_PATH}`;
export const PLATFORM_SESSION_TTL_MS = 12 * 60 * 60 * 1000;

const TOKEN_BYTES = 32;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export interface PlatformCookieSettings {
  /** Cookie name (`__Secure-` prefixed when `secure`). */
  name: string;
  /** Adds `Secure` (HTTPS only); on in production. */
  secure: boolean;
}

export function platformCookieSettings(secure: boolean): PlatformCookieSettings {
  return {
    name: secure ? `__Secure-${PLATFORM_COOKIE_BASE_NAME}` : PLATFORM_COOKIE_BASE_NAME,
    secure,
  };
}

/** A new random session token (what the cookie carries). */
export function newPlatformSessionToken(): string {
  return randomBytes(TOKEN_BYTES).toString('base64url');
}

/** SHA-256 (hex) of a token: what the database stores and looks up. */
export function hashPlatformSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * The platform token from a `Cookie` header, or null when there is none or it is not in the token
 * format (a malformed value is never hashed or looked up).
 */
export function readPlatformToken(
  cookieHeader: string | undefined,
  settings: PlatformCookieSettings,
): string | null {
  if (cookieHeader === undefined || cookieHeader === '') return null;
  for (const part of cookieHeader.split(';')) {
    const separator = part.indexOf('=');
    if (separator === -1) continue;
    if (part.slice(0, separator).trim() !== settings.name) continue;
    const value = part.slice(separator + 1).trim();
    return TOKEN_PATTERN.test(value) ? value : null;
  }
  return null;
}

function cookieAttributes(settings: PlatformCookieSettings, maxAgeSeconds: number): string {
  const parts = [
    `Path=${PLATFORM_COOKIE_PATH}`,
    `Max-Age=${String(maxAgeSeconds)}`,
    'HttpOnly',
    'SameSite=Strict',
  ];
  if (settings.secure) parts.push('Secure');
  return parts.join('; ');
}

/** `Set-Cookie` value that stores `token` until `expiresAt`. */
export function platformSessionCookie(
  settings: PlatformCookieSettings,
  token: string,
  expiresAt: Date,
  now: Date,
): string {
  const maxAge = Math.max(0, Math.floor((expiresAt.getTime() - now.getTime()) / 1000));
  return `${settings.name}=${token}; ${cookieAttributes(settings, maxAge)}`;
}

/** `Set-Cookie` value that removes the platform cookie. */
export function clearedPlatformSessionCookie(settings: PlatformCookieSettings): string {
  return `${settings.name}=; ${cookieAttributes(settings, 0)}`;
}
