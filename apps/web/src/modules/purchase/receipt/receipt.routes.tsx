import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import type { RouteHandle } from '@/core/layout/breadcrumbs';
import { RequirePermission } from '@/core/permissions/RequirePermission';

/**
 * `/purchase/receipts/*`, registered in core/router.tsx. Each page is lazy-loaded (its own chunk);
 * each route checks its permission (view / create / edit) and shows the 403 page without it.
 */
export const goodsReceiptRoutes: RouteObject = {
  path: 'receipts',
  handle: { breadcrumb: SCREENS['purchase.receipt'].label } satisfies RouteHandle,
  element: <RequirePermission permission="purchase.receipt.view" />,
  children: [
    {
      index: true,
      lazy: {
        Component: async () => (await import('./GoodsReceiptListPage')).GoodsReceiptListPage,
      },
    },
    {
      path: 'new',
      handle: { breadcrumb: 'New' } satisfies RouteHandle,
      element: <RequirePermission permission="purchase.receipt.create" />,
      children: [
        {
          index: true,
          lazy: {
            Component: async () => (await import('./GoodsReceiptFormPage')).GoodsReceiptCreatePage,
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
            Component: async () => (await import('./GoodsReceiptViewPage')).GoodsReceiptViewPage,
          },
        },
        {
          path: 'edit',
          handle: { breadcrumb: 'Edit' } satisfies RouteHandle,
          element: <RequirePermission permission="purchase.receipt.edit" />,
          children: [
            {
              index: true,
              lazy: {
                Component: async () =>
                  (await import('./GoodsReceiptFormPage')).GoodsReceiptEditPage,
              },
            },
          ],
        },
      ],
    },
  ],
};
