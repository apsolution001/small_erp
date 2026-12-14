import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import type { RouteHandle } from '@/core/layout/breadcrumbs';
import { RequirePermission } from '@/core/permissions/RequirePermission';

/**
 * `/sales/orders/*`, registered in core/router.tsx. Each page is lazy-loaded (its own chunk);
 * each route checks its permission (view / create / edit) and shows the 403 page without it.
 */
export const salesOrderRoutes: RouteObject = {
  path: 'orders',
  handle: { breadcrumb: SCREENS['sales.order'].label } satisfies RouteHandle,
  element: <RequirePermission permission="sales.order.view" />,
  children: [
    {
      index: true,
      lazy: {
        Component: async () => (await import('./SalesOrderListPage')).SalesOrderListPage,
      },
    },
    {
      path: 'new',
      handle: { breadcrumb: 'New' } satisfies RouteHandle,
      element: <RequirePermission permission="sales.order.create" />,
      children: [
        {
          index: true,
          lazy: {
            Component: async () => (await import('./SalesOrderFormPage')).SalesOrderCreatePage,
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
            Component: async () => (await import('./SalesOrderViewPage')).SalesOrderViewPage,
          },
        },
        {
          path: 'edit',
          handle: { breadcrumb: 'Edit' } satisfies RouteHandle,
          element: <RequirePermission permission="sales.order.edit" />,
          children: [
            {
              index: true,
              lazy: {
                Component: async () => (await import('./SalesOrderFormPage')).SalesOrderEditPage,
              },
            },
          ],
        },
      ],
    },
  ],
};
