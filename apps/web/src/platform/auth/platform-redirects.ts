/**
 * Where the platform login sends the team member. Every `?next=` target goes through
 * `safePlatformNext`: the organization app's open-redirect checks (`safeNextPath`) first, then it
 * must be a page of the master admin area. A link can neither leave the site nor send a platform
 * user into the organization app (which has another login) after logging in.
 */
import type { PlatformSessionResponse } from '@erp/shared';
import { NEXT_PARAM, currentTarget, safeNextPath } from '@/core/auth/auth-redirects';
import { PLATFORM_HOME, PLATFORM_PATHS } from '../platform-paths';

export { NEXT_PARAM };

/** Auth pages are never a `next` target: returning to them after login would loop. */
const NOT_A_TARGET = new Set<string>([PLATFORM_PATHS.login, PLATFORM_PATHS.changePassword]);

function isPlatformPath(pathname: string): boolean {
  return pathname === PLATFORM_HOME || pathname.startsWith(`${PLATFORM_HOME}/`);
}

/** `next` when it is a safe page of the master admin area, else `/platform`. */
export function safePlatformNext(next: string | null | undefined): string {
  const safe = safeNextPath(next);
  const pathname = safe.split(/[?#]/, 1)[0] ?? '';
  if (!isPlatformPath(pathname) || NOT_A_TARGET.has(pathname)) return PLATFORM_HOME;
  return safe;
}

function withNext(path: string, target: string): string {
  const safe = safePlatformNext(target);
  if (safe === PLATFORM_HOME) return path;
  return `${path}?${new URLSearchParams({ [NEXT_PARAM]: safe }).toString()}`;
}

/** The current location as a `next` target. */
export function currentPlatformTarget(location: {
  pathname: string;
  search: string;
  hash: string;
}): string {
  return safePlatformNext(currentTarget(location));
}

export function platformLoginPath(target: string): string {
  return withNext(PLATFORM_PATHS.login, target);
}

export function platformChangePasswordPath(target: string): string {
  return withNext(PLATFORM_PATHS.changePassword, target);
}

/** After login: the forced change-password page first while the password must be changed. */
export function afterPlatformLoginPath(
  session: PlatformSessionResponse,
  next: string | null | undefined,
): string {
  const target = safePlatformNext(next);
  return session.user.mustChangePassword ? platformChangePasswordPath(target) : target;
}
