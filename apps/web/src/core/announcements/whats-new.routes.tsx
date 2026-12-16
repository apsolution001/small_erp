import type { RouteObject } from 'react-router';
import type { RouteHandle } from '../layout/breadcrumbs';

/**
 * `/whats-new` (C2), registered in core/router.tsx beside `accountRoutes` (inside AppLayout).
 * Open to every signed-in user: no permission, only the organization's own announcements.
 */
export const whatsNewRoutes: RouteObject = {
  path: 'whats-new',
  handle: { breadcrumb: "What's new" } satisfies RouteHandle,
  lazy: { Component: async () => (await import('./WhatsNewPage')).WhatsNewPage },
};
