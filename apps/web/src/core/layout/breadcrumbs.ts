/**
 * Breadcrumbs come from the matched routes: a route sets `handle: { breadcrumb: 'Units (UOM)' }`.
 * Every crumb links to its route except the last (the current page) and crumbs marked
 * `breadcrumbLink: false` (a group such as "Masters" that has no page of its own).
 */
export interface RouteHandle {
  readonly breadcrumb?: string;
  readonly breadcrumbLink?: boolean;
}

export interface Breadcrumb {
  readonly label: string;
  /** `null` for the current page and for crumbs without a page. */
  readonly href: string | null;
}

interface MatchLike {
  readonly pathname: string;
  readonly handle: unknown;
}

function routeHandle(handle: unknown): RouteHandle | null {
  if (typeof handle !== 'object' || handle === null) return null;
  return handle;
}

export function breadcrumbsFromMatches(matches: readonly MatchLike[]): Breadcrumb[] {
  const crumbs: { label: string; pathname: string; link: boolean }[] = [];
  for (const match of matches) {
    const handle = routeHandle(match.handle);
    if (typeof handle?.breadcrumb !== 'string' || handle.breadcrumb === '') continue;
    crumbs.push({
      label: handle.breadcrumb,
      pathname: match.pathname,
      link: handle.breadcrumbLink !== false,
    });
  }
  return crumbs.map((crumb, index) => ({
    label: crumb.label,
    href: crumb.link && index < crumbs.length - 1 ? crumb.pathname : null,
  }));
}
