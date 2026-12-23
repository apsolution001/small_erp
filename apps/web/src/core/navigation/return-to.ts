/**
 * "Return back" when one feature opens another feature's page (e.g. a lead's "Add contact person"
 * opens the Contact person form): the opening page's own path travels in the `?returnTo=` search
 * parameter, so it survives a reload (router state would not). The opened form's Cancel and
 * successful Save go back there; without the parameter the form behaves as before.
 *
 * Pure and framework-free; the React side is `use-return-to.ts`.
 *
 * Security: the value comes from the URL, so anyone can craft it. Only a path of THIS app is
 * accepted (`safeReturnPath`); anything else (another site, `//host`, `/\host`, a scheme, control
 * characters) is ignored and the caller's fallback is used. That closes the open redirect.
 */

/** The search parameter that carries the page to return to. */
export const RETURN_TO_PARAM = 'returnTo';

/** Longer values are not a real page of this app (and keep URLs from growing without bound). */
const MAX_RETURN_PATH_LENGTH = 2048;

/** A throwaway origin to resolve the path against: the result must stay on it. */
const SAME_APP_ORIGIN = 'https://return-to.invalid';

/** C0 control characters (U+0000–U+001F) and DEL (U+007F): browsers strip or misread them. */
function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * `value` when it is a path of this app (`/crm/leads/…?page=2`), normalized; else `null`.
 * Rejected: empty, too long, not starting with exactly one `/` (`//host`, `/\host`), any
 * backslash, control characters, or anything that resolves to another origin.
 */
export function safeReturnPath(value: string | null | undefined): string | null {
  if (typeof value !== 'string' || value.length === 0) return null;
  if (value.length > MAX_RETURN_PATH_LENGTH) return null;
  if (!value.startsWith('/') || value.startsWith('//')) return null;
  // Browsers read `\` as `/` in URLs: `/\host` would be another site.
  if (value.includes('\\')) return null;
  if (hasControlCharacter(value)) return null;
  let url: URL;
  try {
    url = new URL(value, SAME_APP_ORIGIN);
  } catch {
    return null;
  }
  if (url.origin !== SAME_APP_ORIGIN) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}

/** Where a link is opened from: the current location's path and search (`useLocation()`). */
export interface ReturnFrom {
  pathname: string;
  search: string;
}

/**
 * The page to return to for `from`: its path and search, without its own `returnTo` (a page
 * opened with one returns to the page itself, not further back, so URLs never nest).
 */
export function returnPathOf(from: ReturnFrom): string | null {
  const params = new URLSearchParams(from.search);
  params.delete(RETURN_TO_PARAM);
  const search = params.toString();
  return safeReturnPath(search === '' ? from.pathname : `${from.pathname}?${search}`);
}

/**
 * `path` (which may already have a search and a hash) with `returnTo` set to `back`. An unsafe
 * `back` (or `null`) leaves `path` unchanged.
 */
export function setReturnTo(path: string, back: string | null): string {
  const safeBack = safeReturnPath(back);
  if (safeBack === null) return path;
  const hashAt = path.indexOf('#');
  const hash = hashAt === -1 ? '' : path.slice(hashAt);
  const beforeHash = hashAt === -1 ? path : path.slice(0, hashAt);
  const queryAt = beforeHash.indexOf('?');
  const pathname = queryAt === -1 ? beforeHash : beforeHash.slice(0, queryAt);
  const params = new URLSearchParams(queryAt === -1 ? '' : beforeHash.slice(queryAt + 1));
  params.set(RETURN_TO_PARAM, safeBack);
  return `${pathname}?${params.toString()}${hash}`;
}

/** A link to `path` that returns to the page it is opened from. */
export function withReturnTo(path: string, from: ReturnFrom): string {
  return setReturnTo(path, returnPathOf(from));
}

/** The validated `returnTo` of a search (`?returnTo=…`), else `null`. */
export function readReturnTo(params: URLSearchParams): string | null {
  return safeReturnPath(params.get(RETURN_TO_PARAM));
}
