import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import type { RouteHandle } from '@/core/layout/breadcrumbs';
import { RequirePermission } from '@/core/permissions/RequirePermission';

/**
 * `/purchase/returns/*`, registered in core/router.tsx. Each page is lazy-loaded (its own chunk);
 * each route checks its permission (view / create / edit) and shows the 403 page without it.
 */
export const purchaseReturnRoutes: RouteObject = {
  path: 'returns',
  handle: { breadcrumb: SCREENS['purchase.return'].label } satisfies RouteHandle,
  element: <RequirePermission permission="purchase.return.view" />,
  children: [
    {
      index: true,
      lazy: {
        Component: async () => (await import('./PurchaseReturnListPage')).PurchaseReturnListPage,
      },
    },
    {
      path: 'new',
      handle: { breadcrumb: 'New' } satisfies RouteHandle,
      element: <RequirePermission permission="purchase.return.create" />,
      children: [
        {
          index: true,
          lazy: {
            Component: async () =>
              (await import('./PurchaseReturnFormPage')).PurchaseReturnCreatePage,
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
              (await import('./PurchaseReturnViewPage')).PurchaseReturnViewPage,
          },
        },
        {
          path: 'edit',
          handle: { breadcrumb: 'Edit' } satisfies RouteHandle,
          element: <RequirePermission permission="purchase.return.edit" />,
          children: [
            {
              index: true,
              lazy: {
                Component: async () =>
                  (await import('./PurchaseReturnFormPage')).PurchaseReturnEditPage,
              },
            },
          ],
        },
      ],
    },
  ],
};
