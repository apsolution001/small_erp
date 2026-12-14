import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import type { RouteHandle } from '@/core/layout/breadcrumbs';
import { RequirePermission } from '@/core/permissions/RequirePermission';

/**
 * `/inventory/bins/*`, registered in core/router.tsx. Each page is lazy-loaded (its own chunk);
 * each route checks its permission (view / create / edit) and shows the 403 page without it.
 */
export const binRoutes: RouteObject = {
  path: 'bins',
  handle: { breadcrumb: SCREENS['inventory.bin'].label } satisfies RouteHandle,
  element: <RequirePermission permission="inventory.bin.view" />,
  children: [
    {
      index: true,
      lazy: { Component: async () => (await import('./BinListPage')).BinListPage },
    },
    {
      path: 'new',
      handle: { breadcrumb: 'New' } satisfies RouteHandle,
      element: <RequirePermission permission="inventory.bin.create" />,
      children: [
        {
          index: true,
          lazy: { Component: async () => (await import('./BinFormPage')).BinCreatePage },
        },
      ],
    },
    {
      path: ':id',
      handle: { breadcrumb: 'Details' } satisfies RouteHandle,
      children: [
        {
          index: true,
          lazy: { Component: async () => (await import('./BinViewPage')).BinViewPage },
        },
        {
          path: 'edit',
          handle: { breadcrumb: 'Edit' } satisfies RouteHandle,
          element: <RequirePermission permission="inventory.bin.edit" />,
          children: [
            {
              index: true,
              lazy: { Component: async () => (await import('./BinFormPage')).BinEditPage },
            },
          ],
        },
      ],
    },
  ],
};
