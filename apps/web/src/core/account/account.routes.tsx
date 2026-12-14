import type { RouteObject } from 'react-router';
import type { RouteHandle } from '../layout/breadcrumbs';
import { NotFoundPage } from '../pages/NotFoundPage';

/**
 * `/account/*`, the user's own pages from the avatar menu (registered in core/router.tsx). Open to
 * every signed-in user: no permission, only their own data.
 */
export const accountRoutes: RouteObject = {
  path: 'account',
  handle: { breadcrumb: 'Account', breadcrumbLink: false } satisfies RouteHandle,
  children: [
    // `/account` alone is not a page.
    { index: true, element: <NotFoundPage /> },
    {
      path: 'profile',
      handle: { breadcrumb: 'My profile' } satisfies RouteHandle,
      lazy: { Component: async () => (await import('./ProfilePage')).ProfilePage },
    },
    {
      path: 'security',
      handle: { breadcrumb: 'Security' } satisfies RouteHandle,
      lazy: { Component: async () => (await import('./SecurityPage')).SecurityPage },
    },
  ],
};
