import type { RouteObject } from 'react-router';
import type { RouteHandle } from '@/core/layout/breadcrumbs';

/**
 * `/platform/announcements/*` (added to the children of the platform layout in
 * `platform/platform.routes.tsx`, so it sits behind `RequirePlatformSession`). Pages are lazy.
 */
export const announcementRoutes: RouteObject = {
  path: 'announcements',
  handle: { breadcrumb: 'Announcements' } satisfies RouteHandle,
  children: [
    {
      index: true,
      lazy: {
        Component: async () => (await import('./AnnouncementListPage')).AnnouncementListPage,
      },
    },
    {
      path: 'new',
      handle: { breadcrumb: 'New' } satisfies RouteHandle,
      lazy: {
        Component: async () => (await import('./AnnouncementFormPage')).AnnouncementCreatePage,
      },
    },
    {
      path: ':id',
      handle: { breadcrumb: 'Details' } satisfies RouteHandle,
      lazy: {
        Component: async () => (await import('./AnnouncementFormPage')).AnnouncementDetailPage,
      },
    },
  ],
};
