import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import type { RouteHandle } from '@/core/layout/breadcrumbs';
import { RequirePermission } from '@/core/permissions/RequirePermission';

/**
 * `/purchase/orders/*`, registered in core/router.tsx. Each page is lazy-loaded (its own chunk);
 * each route checks its permission (view / create / edit) and shows the 403 page without it.
 */
export const purchaseOrderRoutes: RouteObject = {
  path: 'orders',
  handle: { breadcrumb: SCREENS['purchase.order'].label } satisfies RouteHandle,
  element: <RequirePermission permission="purchase.order.view" />,
  children: [
    {
      index: true,
      lazy: {
        Component: async () => (await import('./PurchaseOrderListPage')).PurchaseOrderListPage,
      },
    },
    {
      path: 'new',
      handle: { breadcrumb: 'New' } satisfies RouteHandle,
      element: <RequirePermission permission="purchase.order.create" />,
      children: [
        {
          index: true,
          lazy: {
            Component: async () =>
              (await import('./PurchaseOrderFormPage')).PurchaseOrderCreatePage,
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
            Component: async () => (await import('./PurchaseOrderViewPage')).PurchaseOrderViewPage,
          },
        },
        {
          path: 'edit',
          handle: { breadcrumb: 'Edit' } satisfies RouteHandle,
          element: <RequirePermission permission="purchase.order.edit" />,
          children: [
            {
              index: true,
              lazy: {
                Component: async () =>
                  (await import('./PurchaseOrderFormPage')).PurchaseOrderEditPage,
              },
            },
          ],
        },
      ],
    },
  ],
};
