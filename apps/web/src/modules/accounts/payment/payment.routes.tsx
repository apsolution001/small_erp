import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import type { RouteHandle } from '@/core/layout/breadcrumbs';
import { RequirePermission } from '@/core/permissions/RequirePermission';

/**
 * `/accounts/payments/*`, registered in core/router.tsx. Each page is lazy-loaded (its own chunk);
 * each route checks its permission (view / create / edit) and shows the 403 page without it.
 */
export const paymentRoutes: RouteObject = {
  path: 'payments',
  handle: { breadcrumb: SCREENS['accounts.payment'].label } satisfies RouteHandle,
  element: <RequirePermission permission="accounts.payment.view" />,
  children: [
    {
      index: true,
      lazy: { Component: async () => (await import('./PaymentListPage')).PaymentListPage },
    },
    {
      path: 'new',
      handle: { breadcrumb: 'New' } satisfies RouteHandle,
      element: <RequirePermission permission="accounts.payment.create" />,
      children: [
        {
          index: true,
          lazy: {
            Component: async () => (await import('./PaymentFormPage')).PaymentCreatePage,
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
          lazy: { Component: async () => (await import('./PaymentViewPage')).PaymentViewPage },
        },
        {
          path: 'edit',
          handle: { breadcrumb: 'Edit' } satisfies RouteHandle,
          element: <RequirePermission permission="accounts.payment.edit" />,
          children: [
            {
              index: true,
              lazy: {
                Component: async () => (await import('./PaymentFormPage')).PaymentEditPage,
              },
            },
          ],
        },
      ],
    },
  ],
};
