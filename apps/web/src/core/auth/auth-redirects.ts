/**
 * Where the login system sends the user. Every redirect target that comes from the URL (`?next=`)
 * goes through `safeNextPath`, so a crafted link can never send a user to another site after login
 * (open redirect).
 */
import type { SessionResponse } from '@erp/shared';

export const AUTH_PATHS = {
  login: '/login',
  signup: '/signup',
  forgotPassword: '/forgot-password',
  changePassword: '/change-password',
} as const;

/**
 * Where the app starts when there is no (safe) `next`: the dashboard. `/` is the public website
 * (`apps/site`), served by Nginx in front of the app.
 */
export const HOME_PATH = '/dashboard';

/** The search parameter that carries the page to return to. */
export const NEXT_PARAM = 'next';

/** Longer targets are refused: no real page of the app has a URL this long. */
const MAX_NEXT_LENGTH = 2048;

/** A throwaway origin used only to let `URL` resolve the target; never navigated to. */
const PROBE_ORIGIN = 'http://next.invalid';

/** Auth pages are never a `next` target: returning to them after login would loop. */
const NOT_A_TARGET = new Set<string>(Object.values(AUTH_PATHS));

// Control characters (tab, newline, …) are silently dropped by URL parsers, so `/\t/evil.com`
// would become `//evil.com`. Backslashes are read as `/` by browsers (`/\evil.com` → `//evil.com`).
// eslint-disable-next-line no-control-regex
const FORBIDDEN_CHARACTERS = /[\u0000-\u001f\u007f\\]/;

function safeDecode(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

/**
 * Returns `next` when it is a path on this site, otherwise the dashboard. Accepted: `/sales/invoices?page=2`.
 * Refused: empty, relative (`sales`), protocol-relative (`//evil.com`), with a scheme
 * (`https://evil.com`, `javascript:…`), with a backslash or control character, a percent-encoded
 * variant of those (`/%2F%2Fevil.com`, `/%5Cevil.com`), or an auth page (`/login`).
 */
export function safeNextPath(next: string | null | undefined): string {
  if (!next || next.length > MAX_NEXT_LENGTH) return HOME_PATH;
  if (!next.startsWith('/') || next.startsWith('//')) return HOME_PATH;
  if (FORBIDDEN_CHARACTERS.test(next)) return HOME_PATH;

  let url: URL;
  try {
    url = new URL(next, PROBE_ORIGIN);
  } catch {
    return HOME_PATH;
  }
  if (url.origin !== PROBE_ORIGIN) return HOME_PATH;

  // Defence in depth: the decoded path must pass the same checks, in case any layer decodes it.
  const decodedPath = safeDecode(url.pathname);
  if (
    decodedPath === null ||
    decodedPath.startsWith('//') ||
    FORBIDDEN_CHARACTERS.test(decodedPath)
  ) {
    return HOME_PATH;
  }
  if (NOT_A_TARGET.has(url.pathname)) return HOME_PATH;

  return `${url.pathname}${url.search}${url.hash}`;
}

/** `path?next=<target>`; the home page is the default target, so it is left out. */
function withNext(path: string, target: string): string {
  if (target === HOME_PATH) return path;
  return `${path}?${new URLSearchParams({ [NEXT_PARAM]: target }).toString()}`;
}

/** The current location as a `next` target (path + query + hash). */
export function currentTarget(location: { pathname: string; search: string; hash: string }) {
  return safeNextPath(`${location.pathname}${location.search}${location.hash}`);
}

/** `/login?next=…`: a logged-out visit to a protected page returns there after login. */
export function loginPath(target: string): string {
  return withNext(AUTH_PATHS.login, safeNextPath(target));
}

/** `/signup?next=…`: the link from the login page keeps the page to return to. */
export function signupPath(target: string): string {
  return withNext(AUTH_PATHS.signup, safeNextPath(target));
}

/** `/forgot-password?next=…`: the link from the login page keeps the page to return to. */
export function forgotPasswordPath(target: string): string {
  return withNext(AUTH_PATHS.forgotPassword, safeNextPath(target));
}

/** Router state of `/login` right after a password reset, so it can say that it worked. */
export interface LoginPageState {
  passwordReset: true;
}

export function isPasswordResetState(state: unknown): state is LoginPageState {
  return (
    typeof state === 'object' &&
    state !== null &&
    'passwordReset' in state &&
    state.passwordReset === true
  );
}

/** `/change-password?next=…`: a forced password change continues to the page asked for. */
export function changePasswordPath(target: string): string {
  return withNext(AUTH_PATHS.changePassword, safeNextPath(target));
}

/**
 * Where a logged-in user goes from a guest page (login, sign-up) or after changing the password:
 * the safe `next`, or the change-password page first while the password must be changed.
 */
export function afterLoginPath(session: SessionResponse, next: string | null | undefined): string {
  const target = safeNextPath(next);
  return session.user.mustChangePassword ? changePasswordPath(target) : target;
}
