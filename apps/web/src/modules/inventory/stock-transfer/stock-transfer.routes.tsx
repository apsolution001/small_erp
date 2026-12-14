import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import type { RouteHandle } from '@/core/layout/breadcrumbs';
import { RequirePermission } from '@/core/permissions/RequirePermission';

/**
 * `/inventory/stock-transfers/*`, registered in core/router.tsx. Each page is lazy-loaded (its own
 * chunk); each route checks its permission (view / create / edit) and shows the 403 page without it.
 */
export const stockTransferRoutes: RouteObject = {
  path: 'stock-transfers',
  handle: { breadcrumb: SCREENS['inventory.stockTransfer'].label } satisfies RouteHandle,
  element: <RequirePermission permission="inventory.stockTransfer.view" />,
  children: [
    {
      index: true,
      lazy: {
        Component: async () => (await import('./StockTransferListPage')).StockTransferListPage,
      },
    },
    {
      path: 'new',
      handle: { breadcrumb: 'New' } satisfies RouteHandle,
      element: <RequirePermission permission="inventory.stockTransfer.create" />,
      children: [
        {
          index: true,
          lazy: {
            Component: async () =>
              (await import('./StockTransferFormPage')).StockTransferCreatePage,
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
            Component: async () => (await import('./StockTransferViewPage')).StockTransferViewPage,
          },
        },
        {
          path: 'edit',
          handle: { breadcrumb: 'Edit' } satisfies RouteHandle,
          element: <RequirePermission permission="inventory.stockTransfer.edit" />,
          children: [
            {
              index: true,
              lazy: {
                Component: async () =>
                  (await import('./StockTransferFormPage')).StockTransferEditPage,
              },
            },
          ],
        },
      ],
    },
  ],
};
