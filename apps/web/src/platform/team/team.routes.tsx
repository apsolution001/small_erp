import type { RouteObject } from 'react-router';
import type { RouteHandle } from '@/core/layout/breadcrumbs';

/** `/platform/team/*`, behind `RequirePlatformSession` (platform.routes.tsx). Pages are lazy. */
export const teamRoutes: RouteObject = {
  path: 'team',
  handle: { breadcrumb: 'Team' } satisfies RouteHandle,
  children: [
    {
      index: true,
      lazy: { Component: async () => (await import('./TeamListPage')).TeamListPage },
    },
    {
      path: 'new',
      handle: { breadcrumb: 'Add' } satisfies RouteHandle,
      lazy: { Component: async () => (await import('./AddTeamMemberPage')).AddTeamMemberPage },
    },
  ],
};
