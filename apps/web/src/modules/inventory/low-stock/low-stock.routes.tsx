import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import type { RouteHandle } from '@/core/layout/breadcrumbs';
import { RequirePermission } from '@/core/permissions/RequirePermission';

/**
 * `/inventory/low-stock`, registered in core/router.tsx. One lazy-loaded report page behind
 * `inventory.lowStock.view` (the 403 page without it). The menu badge uses `useLowStockCount`.
 */
export const lowStockRoutes: RouteObject = {
  path: 'low-stock',
  handle: { breadcrumb: SCREENS['inventory.lowStock'].label } satisfies RouteHandle,
  element: <RequirePermission permission="inventory.lowStock.view" />,
  children: [
    {
      index: true,
      lazy: { Component: async () => (await import('./LowStockPage')).LowStockPage },
    },
  ],
};
