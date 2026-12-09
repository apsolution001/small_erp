import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import { RequirePermission } from '@/core/permissions/RequirePermission';
import type { RouteHandle } from '@/core/layout/breadcrumbs';

/**
 * `/masters/payment-terms/*`. Each page is lazy-loaded (its own chunk); each route checks its
 * permission (view / create / edit) and shows the 403 page without it.
 */
export const paymentTermRoutes: RouteObject = {
  path: 'payment-terms',
  handle: { breadcrumb: SCREENS['masters.paymentTerm'].label } satisfies RouteHandle,
  element: <RequirePermission permission="masters.paymentTerm.view" />,
  children: [
    {
      index: true,
      lazy: {
        Component: async () => (await import('./PaymentTermListPage')).PaymentTermListPage,
      },
    },
    {
      path: 'new',
      handle: { breadcrumb: 'New' } satisfies RouteHandle,
      element: <RequirePermission permission="masters.paymentTerm.create" />,
      children: [
        {
          index: true,
          lazy: {
            Component: async () => (await import('./PaymentTermFormPage')).PaymentTermCreatePage,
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
            Component: async () => (await import('./PaymentTermViewPage')).PaymentTermViewPage,
          },
        },
        {
          path: 'edit',
          handle: { breadcrumb: 'Edit' } satisfies RouteHandle,
          element: <RequirePermission permission="masters.paymentTerm.edit" />,
          children: [
            {
              index: true,
              lazy: {
                Component: async () => (await import('./PaymentTermFormPage')).PaymentTermEditPage,
              },
            },
          ],
        },
      ],
    },
  ],
};
