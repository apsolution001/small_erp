import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import type { RouteHandle } from '@/core/layout/breadcrumbs';
import { RequirePermission } from '@/core/permissions/RequirePermission';

/**
 * `/settings/users/*`, registered in core/router.tsx. Each page is lazy-loaded (its own chunk);
 * each route checks its permission (view / create / edit) and shows the 403 page without it.
 */
export const userRoutes: RouteObject = {
  path: 'users',
  handle: { breadcrumb: SCREENS['settings.users'].label } satisfies RouteHandle,
  element: <RequirePermission permission="settings.users.view" />,
  children: [
    {
      index: true,
      lazy: { Component: async () => (await import('./UserListPage')).UserListPage },
    },
    {
      path: 'new',
      handle: { breadcrumb: 'New' } satisfies RouteHandle,
      element: <RequirePermission permission="settings.users.create" />,
      children: [
        {
          index: true,
          lazy: { Component: async () => (await import('./UserFormPage')).UserCreatePage },
        },
      ],
    },
    {
      path: ':id',
      handle: { breadcrumb: 'Details' } satisfies RouteHandle,
      children: [
        {
          index: true,
          lazy: { Component: async () => (await import('./UserViewPage')).UserViewPage },
        },
        {
          path: 'edit',
          handle: { breadcrumb: 'Edit' } satisfies RouteHandle,
          element: <RequirePermission permission="settings.users.edit" />,
          children: [
            {
              index: true,
              lazy: { Component: async () => (await import('./UserFormPage')).UserEditPage },
            },
          ],
        },
      ],
    },
  ],
};
