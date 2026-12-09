import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import type { RouteHandle } from '@/core/layout/breadcrumbs';
import { RequirePermission } from '@/core/permissions/RequirePermission';

/**
 * `/settings/roles/*`. Each page is lazy-loaded (its own chunk); each route checks its permission
 * (view / create / edit) and shows the 403 page without it.
 */
export const roleRoutes: RouteObject = {
  path: 'roles',
  handle: { breadcrumb: SCREENS['settings.roles'].label } satisfies RouteHandle,
  element: <RequirePermission permission="settings.roles.view" />,
  children: [
    {
      index: true,
      lazy: { Component: async () => (await import('./RoleListPage')).RoleListPage },
    },
    {
      path: 'new',
      handle: { breadcrumb: 'New' } satisfies RouteHandle,
      element: <RequirePermission permission="settings.roles.create" />,
      children: [
        {
          index: true,
          lazy: { Component: async () => (await import('./RoleFormPage')).RoleCreatePage },
        },
      ],
    },
    {
      path: ':id',
      handle: { breadcrumb: 'Details' } satisfies RouteHandle,
      children: [
        {
          index: true,
          lazy: { Component: async () => (await import('./RoleViewPage')).RoleViewPage },
        },
        {
          path: 'edit',
          handle: { breadcrumb: 'Edit' } satisfies RouteHandle,
          element: <RequirePermission permission="settings.roles.edit" />,
          children: [
            {
              index: true,
              lazy: { Component: async () => (await import('./RoleFormPage')).RoleEditPage },
            },
          ],
        },
      ],
    },
  ],
};
