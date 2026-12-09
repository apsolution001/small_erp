import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import { RequirePermission } from '@/core/permissions/RequirePermission';
import type { RouteHandle } from '@/core/layout/breadcrumbs';

/**
 * `/masters/warehouses/*`. Each page is lazy-loaded (its own chunk); each route checks its
 * permission (view / create / edit) and shows the 403 page without it.
 */
export const warehouseRoutes: RouteObject = {
  path: 'warehouses',
  handle: { breadcrumb: SCREENS['masters.warehouse'].label } satisfies RouteHandle,
  element: <RequirePermission permission="masters.warehouse.view" />,
  children: [
    {
      index: true,
      lazy: { Component: async () => (await import('./WarehouseListPage')).WarehouseListPage },
    },
    {
      path: 'new',
      handle: { breadcrumb: 'New' } satisfies RouteHandle,
      element: <RequirePermission permission="masters.warehouse.create" />,
      children: [
        {
          index: true,
          lazy: {
            Component: async () => (await import('./WarehouseFormPage')).WarehouseCreatePage,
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
          lazy: { Component: async () => (await import('./WarehouseViewPage')).WarehouseViewPage },
        },
        {
          path: 'edit',
          handle: { breadcrumb: 'Edit' } satisfies RouteHandle,
          element: <RequirePermission permission="masters.warehouse.edit" />,
          children: [
            {
              index: true,
              lazy: {
                Component: async () => (await import('./WarehouseFormPage')).WarehouseEditPage,
              },
            },
          ],
        },
      ],
    },
  ],
};
