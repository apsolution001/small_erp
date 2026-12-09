import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import { RequirePermission } from '@/core/permissions/RequirePermission';
import type { RouteHandle } from '@/core/layout/breadcrumbs';

/**
 * `/masters/suppliers/*`. Each page is lazy-loaded (its own chunk); each route checks its
 * permission (view / create / edit) and shows the 403 page without it.
 */
export const supplierRoutes: RouteObject = {
  path: 'suppliers',
  handle: { breadcrumb: SCREENS['masters.supplier'].label } satisfies RouteHandle,
  element: <RequirePermission permission="masters.supplier.view" />,
  children: [
    {
      index: true,
      lazy: { Component: async () => (await import('./SupplierListPage')).SupplierListPage },
    },
    {
      path: 'new',
      handle: { breadcrumb: 'New' } satisfies RouteHandle,
      element: <RequirePermission permission="masters.supplier.create" />,
      children: [
        {
          index: true,
          lazy: { Component: async () => (await import('./SupplierFormPage')).SupplierCreatePage },
        },
      ],
    },
    {
      path: ':id',
      handle: { breadcrumb: 'Details' } satisfies RouteHandle,
      children: [
        {
          index: true,
          lazy: { Component: async () => (await import('./SupplierViewPage')).SupplierViewPage },
        },
        {
          path: 'edit',
          handle: { breadcrumb: 'Edit' } satisfies RouteHandle,
          element: <RequirePermission permission="masters.supplier.edit" />,
          children: [
            {
              index: true,
              lazy: {
                Component: async () => (await import('./SupplierFormPage')).SupplierEditPage,
              },
            },
          ],
        },
      ],
    },
  ],
};
