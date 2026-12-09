import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import { RequirePermission } from '@/core/permissions/RequirePermission';
import type { RouteHandle } from '@/core/layout/breadcrumbs';

/**
 * `/masters/uoms/*`. Each page is lazy-loaded (its own chunk); each route checks its permission
 * (view / create / edit) and shows the 403 page without it.
 */
export const uomRoutes: RouteObject = {
  path: 'uoms',
  handle: { breadcrumb: SCREENS['masters.uom'].label } satisfies RouteHandle,
  element: <RequirePermission permission="masters.uom.view" />,
  children: [
    {
      index: true,
      lazy: { Component: async () => (await import('./UomListPage')).UomListPage },
    },
    {
      path: 'new',
      handle: { breadcrumb: 'New' } satisfies RouteHandle,
      element: <RequirePermission permission="masters.uom.create" />,
      children: [
        {
          index: true,
          lazy: { Component: async () => (await import('./UomFormPage')).UomCreatePage },
        },
      ],
    },
    {
      path: ':id',
      handle: { breadcrumb: 'Details' } satisfies RouteHandle,
      children: [
        {
          index: true,
          lazy: { Component: async () => (await import('./UomViewPage')).UomViewPage },
        },
        {
          path: 'edit',
          handle: { breadcrumb: 'Edit' } satisfies RouteHandle,
          element: <RequirePermission permission="masters.uom.edit" />,
          children: [
            {
              index: true,
              lazy: { Component: async () => (await import('./UomFormPage')).UomEditPage },
            },
          ],
        },
      ],
    },
  ],
};
