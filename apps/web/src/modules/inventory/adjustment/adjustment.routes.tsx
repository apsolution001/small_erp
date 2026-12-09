import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import type { RouteHandle } from '@/core/layout/breadcrumbs';
import { RequirePermission } from '@/core/permissions/RequirePermission';

/**
 * `/inventory/adjustments/*`, registered in core/router.tsx. Each page is lazy-loaded (its own
 * chunk); each route checks its permission (view / create / edit) and shows the 403 page without it.
 */
export const stockAdjustmentRoutes: RouteObject = {
  path: 'adjustments',
  handle: { breadcrumb: SCREENS['inventory.adjustment'].label } satisfies RouteHandle,
  element: <RequirePermission permission="inventory.adjustment.view" />,
  children: [
    {
      index: true,
      lazy: {
        Component: async () => (await import('./StockAdjustmentListPage')).StockAdjustmentListPage,
      },
    },
    {
      path: 'new',
      handle: { breadcrumb: 'New' } satisfies RouteHandle,
      element: <RequirePermission permission="inventory.adjustment.create" />,
      children: [
        {
          index: true,
          lazy: {
            Component: async () =>
              (await import('./StockAdjustmentFormPage')).StockAdjustmentCreatePage,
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
            Component: async () =>
              (await import('./StockAdjustmentViewPage')).StockAdjustmentViewPage,
          },
        },
        {
          path: 'edit',
          handle: { breadcrumb: 'Edit' } satisfies RouteHandle,
          element: <RequirePermission permission="inventory.adjustment.edit" />,
          children: [
            {
              index: true,
              lazy: {
                Component: async () =>
                  (await import('./StockAdjustmentFormPage')).StockAdjustmentEditPage,
              },
            },
          ],
        },
      ],
    },
  ],
};
