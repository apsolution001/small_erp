import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import type { RouteHandle } from '@/core/layout/breadcrumbs';
import { RequirePermission } from '@/core/permissions/RequirePermission';

/**
 * `/purchase/bills/*`, registered in core/router.tsx. Each page is lazy-loaded (its own chunk);
 * each route checks its permission (view / create / edit) and shows the 403 page without it.
 */
export const purchaseBillRoutes: RouteObject = {
  path: 'bills',
  handle: { breadcrumb: SCREENS['purchase.bill'].label } satisfies RouteHandle,
  element: <RequirePermission permission="purchase.bill.view" />,
  children: [
    {
      index: true,
      lazy: {
        Component: async () => (await import('./PurchaseBillListPage')).PurchaseBillListPage,
      },
    },
    {
      path: 'new',
      handle: { breadcrumb: 'New' } satisfies RouteHandle,
      element: <RequirePermission permission="purchase.bill.create" />,
      children: [
        {
          index: true,
          lazy: {
            Component: async () => (await import('./PurchaseBillFormPage')).PurchaseBillCreatePage,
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
            Component: async () => (await import('./PurchaseBillViewPage')).PurchaseBillViewPage,
          },
        },
        {
          path: 'edit',
          handle: { breadcrumb: 'Edit' } satisfies RouteHandle,
          element: <RequirePermission permission="purchase.bill.edit" />,
          children: [
            {
              index: true,
              lazy: {
                Component: async () =>
                  (await import('./PurchaseBillFormPage')).PurchaseBillEditPage,
              },
            },
          ],
        },
      ],
    },
  ],
};
