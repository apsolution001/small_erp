import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import type { RouteHandle } from '@/core/layout/breadcrumbs';
import { RequirePermission } from '@/core/permissions/RequirePermission';

/**
 * `/sales/returns/*`, registered in core/router.tsx. Each page is lazy-loaded (its own chunk);
 * each route checks its permission (view / create / edit) and shows the 403 page without it.
 */
export const salesReturnRoutes: RouteObject = {
  path: 'returns',
  handle: { breadcrumb: SCREENS['sales.return'].label } satisfies RouteHandle,
  element: <RequirePermission permission="sales.return.view" />,
  children: [
    {
      index: true,
      lazy: {
        Component: async () => (await import('./SalesReturnListPage')).SalesReturnListPage,
      },
    },
    {
      path: 'new',
      handle: { breadcrumb: 'New' } satisfies RouteHandle,
      element: <RequirePermission permission="sales.return.create" />,
      children: [
        {
          index: true,
          lazy: {
            Component: async () => (await import('./SalesReturnFormPage')).SalesReturnCreatePage,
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
            Component: async () => (await import('./SalesReturnViewPage')).SalesReturnViewPage,
          },
        },
        {
          path: 'edit',
          handle: { breadcrumb: 'Edit' } satisfies RouteHandle,
          element: <RequirePermission permission="sales.return.edit" />,
          children: [
            {
              index: true,
              lazy: {
                Component: async () => (await import('./SalesReturnFormPage')).SalesReturnEditPage,
              },
            },
          ],
        },
      ],
    },
  ],
};
