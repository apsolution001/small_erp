import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import { RequirePermission } from '@/core/permissions/RequirePermission';
import type { RouteHandle } from '@/core/layout/breadcrumbs';

/**
 * `/masters/customers/*`. Each page is lazy-loaded (its own chunk); each route checks its permission
 * (view / create / edit) and shows the 403 page without it.
 */
export const customerRoutes: RouteObject = {
  path: 'customers',
  handle: { breadcrumb: SCREENS['masters.customer'].label } satisfies RouteHandle,
  element: <RequirePermission permission="masters.customer.view" />,
  children: [
    {
      index: true,
      lazy: { Component: async () => (await import('./CustomerListPage')).CustomerListPage },
    },
    {
      path: 'new',
      handle: { breadcrumb: 'New' } satisfies RouteHandle,
      element: <RequirePermission permission="masters.customer.create" />,
      children: [
        {
          index: true,
          lazy: { Component: async () => (await import('./CustomerFormPage')).CustomerCreatePage },
        },
      ],
    },
    {
      path: ':id',
      handle: { breadcrumb: 'Details' } satisfies RouteHandle,
      children: [
        {
          index: true,
          lazy: { Component: async () => (await import('./CustomerViewPage')).CustomerViewPage },
        },
        {
          path: 'edit',
          handle: { breadcrumb: 'Edit' } satisfies RouteHandle,
          element: <RequirePermission permission="masters.customer.edit" />,
          children: [
            {
              index: true,
              lazy: {
                Component: async () => (await import('./CustomerFormPage')).CustomerEditPage,
              },
            },
          ],
        },
      ],
    },
  ],
};
