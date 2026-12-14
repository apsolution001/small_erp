import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import type { RouteHandle } from '@/core/layout/breadcrumbs';
import { RequirePermission } from '@/core/permissions/RequirePermission';

/**
 * `/accounts/receipts/*`, registered in core/router.tsx. Each page is lazy-loaded (its own chunk);
 * each route checks its permission (view / create / edit) and shows the 403 page without it.
 */
export const receiptRoutes: RouteObject = {
  path: 'receipts',
  handle: { breadcrumb: SCREENS['accounts.receipt'].label } satisfies RouteHandle,
  element: <RequirePermission permission="accounts.receipt.view" />,
  children: [
    {
      index: true,
      lazy: { Component: async () => (await import('./ReceiptListPage')).ReceiptListPage },
    },
    {
      path: 'new',
      handle: { breadcrumb: 'New' } satisfies RouteHandle,
      element: <RequirePermission permission="accounts.receipt.create" />,
      children: [
        {
          index: true,
          lazy: {
            Component: async () => (await import('./ReceiptFormPage')).ReceiptCreatePage,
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
          lazy: { Component: async () => (await import('./ReceiptViewPage')).ReceiptViewPage },
        },
        {
          path: 'edit',
          handle: { breadcrumb: 'Edit' } satisfies RouteHandle,
          element: <RequirePermission permission="accounts.receipt.edit" />,
          children: [
            {
              index: true,
              lazy: {
                Component: async () => (await import('./ReceiptFormPage')).ReceiptEditPage,
              },
            },
          ],
        },
      ],
    },
  ],
};
