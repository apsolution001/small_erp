import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import type { RouteHandle } from '@/core/layout/breadcrumbs';
import { RequirePermission } from '@/core/permissions/RequirePermission';

/**
 * `/inventory/opening-stock/*`, registered in core/router.tsx. Each page is lazy-loaded (its own
 * chunk); each route checks its permission (view / create / edit) and shows the 403 page without it.
 */
export const openingStockRoutes: RouteObject = {
  path: 'opening-stock',
  handle: { breadcrumb: SCREENS['inventory.openingStock'].label } satisfies RouteHandle,
  element: <RequirePermission permission="inventory.openingStock.view" />,
  children: [
    {
      index: true,
      lazy: {
        Component: async () => (await import('./OpeningStockListPage')).OpeningStockListPage,
      },
    },
    {
      path: 'new',
      handle: { breadcrumb: 'New' } satisfies RouteHandle,
      element: <RequirePermission permission="inventory.openingStock.create" />,
      children: [
        {
          index: true,
          lazy: {
            Component: async () => (await import('./OpeningStockFormPage')).OpeningStockCreatePage,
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
          lazy: {
            Component: async () => (await import('./OpeningStockViewPage')).OpeningStockViewPage,
          },
        },
        {
          path: 'edit',
          handle: { breadcrumb: 'Edit' } satisfies RouteHandle,
          element: <RequirePermission permission="inventory.openingStock.edit" />,
          children: [
            {
              index: true,
              lazy: {
                Component: async () =>
                  (await import('./OpeningStockFormPage')).OpeningStockEditPage,
              },
            },
          ],
        },
      ],
    },
  ],
};
