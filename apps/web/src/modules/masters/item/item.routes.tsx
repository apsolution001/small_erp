import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import { RequirePermission } from '@/core/permissions/RequirePermission';
import type { RouteHandle } from '@/core/layout/breadcrumbs';

/**
 * `/masters/items/*`. Each page is lazy-loaded (its own chunk); each route checks its permission
 * (view / create / edit) and shows the 403 page without it.
 */
export const itemRoutes: RouteObject = {
  path: 'items',
  handle: { breadcrumb: SCREENS['masters.item'].label } satisfies RouteHandle,
  element: <RequirePermission permission="masters.item.view" />,
  children: [
    {
      index: true,
      lazy: { Component: async () => (await import('./ItemListPage')).ItemListPage },
    },
    {
      path: 'new',
      handle: { breadcrumb: 'New' } satisfies RouteHandle,
      element: <RequirePermission permission="masters.item.create" />,
      children: [
        {
          index: true,
          lazy: { Component: async () => (await import('./ItemFormPage')).ItemCreatePage },
        },
      ],
    },
    {
      path: ':id',
      handle: { breadcrumb: 'Details' } satisfies RouteHandle,
      children: [
        {
          index: true,
          lazy: { Component: async () => (await import('./ItemViewPage')).ItemViewPage },
        },
        {
          path: 'edit',
          handle: { breadcrumb: 'Edit' } satisfies RouteHandle,
          element: <RequirePermission permission="masters.item.edit" />,
          children: [
            {
              index: true,
              lazy: { Component: async () => (await import('./ItemFormPage')).ItemEditPage },
            },
          ],
        },
      ],
    },
  ],
};
