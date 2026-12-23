import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import type { RouteHandle } from '@/core/layout/breadcrumbs';
import { RequirePermission } from '@/core/permissions/RequirePermission';

/**
 * `/crm/activities/*` (the Activities screen; `follow-up` in code), registered in core/router.tsx.
 * Each page is lazy-loaded (its own chunk); each route checks its permission and shows the 403 page
 * without it.
 */
export const followUpRoutes: RouteObject = {
  path: 'activities',
  handle: { breadcrumb: SCREENS['crm.followUp'].label } satisfies RouteHandle,
  element: <RequirePermission permission="crm.followUp.view" />,
  children: [
    {
      index: true,
      lazy: { Component: async () => (await import('./FollowUpListPage')).FollowUpListPage },
    },
    {
      path: 'new',
      handle: { breadcrumb: 'New' } satisfies RouteHandle,
      element: <RequirePermission permission="crm.followUp.create" />,
      children: [
        {
          index: true,
          lazy: {
            Component: async () => (await import('./FollowUpFormPage')).FollowUpCreatePage,
          },
        },
      ],
    },
    {
      path: ':id',
      handle: { breadcrumb: 'Details' } satisfies RouteHandle,
      children: [
        {
          index: true,
          lazy: { Component: async () => (await import('./FollowUpViewPage')).FollowUpViewPage },
        },
        {
          path: 'edit',
          handle: { breadcrumb: 'Edit' } satisfies RouteHandle,
          element: <RequirePermission permission="crm.followUp.edit" />,
          children: [
            {
              index: true,
              lazy: {
                Component: async () => (await import('./FollowUpFormPage')).FollowUpEditPage,
              },
            },
          ],
        },
      ],
    },
  ],
};
