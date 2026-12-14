import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import type { RouteHandle } from '@/core/layout/breadcrumbs';
import { RequirePermission } from '@/core/permissions/RequirePermission';

/**
 * `/sales/delivery-challans/*`, registered in core/router.tsx. Each page is lazy-loaded (its own
 * chunk); each route checks its permission (view / create / edit) and shows the 403 page without it.
 */
export const deliveryChallanRoutes: RouteObject = {
  path: 'delivery-challans',
  handle: { breadcrumb: SCREENS['sales.deliveryChallan'].label } satisfies RouteHandle,
  element: <RequirePermission permission="sales.deliveryChallan.view" />,
  children: [
    {
      index: true,
      lazy: {
        Component: async () => (await import('./DeliveryChallanListPage')).DeliveryChallanListPage,
      },
    },
    {
      path: 'new',
      handle: { breadcrumb: 'New' } satisfies RouteHandle,
      element: <RequirePermission permission="sales.deliveryChallan.create" />,
      children: [
        {
          index: true,
          lazy: {
            Component: async () =>
              (await import('./DeliveryChallanFormPage')).DeliveryChallanCreatePage,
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
              (await import('./DeliveryChallanViewPage')).DeliveryChallanViewPage,
          },
        },
        {
          path: 'edit',
          handle: { breadcrumb: 'Edit' } satisfies RouteHandle,
          element: <RequirePermission permission="sales.deliveryChallan.edit" />,
          children: [
            {
              index: true,
              lazy: {
                Component: async () =>
                  (await import('./DeliveryChallanFormPage')).DeliveryChallanEditPage,
              },
            },
          ],
        },
      ],
    },
  ],
};
