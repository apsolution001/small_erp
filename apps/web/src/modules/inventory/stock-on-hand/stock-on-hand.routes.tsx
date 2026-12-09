import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import type { RouteHandle } from '@/core/layout/breadcrumbs';
import { RequirePermission } from '@/core/permissions/RequirePermission';

/**
 * `/inventory/stock-on-hand`, registered in core/router.tsx. One lazy-loaded report page behind
 * `inventory.stockOnHand.view` (the 403 page without it).
 */
export const stockOnHandRoutes: RouteObject = {
  path: 'stock-on-hand',
  handle: { breadcrumb: SCREENS['inventory.stockOnHand'].label } satisfies RouteHandle,
  element: <RequirePermission permission="inventory.stockOnHand.view" />,
  children: [
    {
      index: true,
      lazy: { Component: async () => (await import('./StockOnHandPage')).StockOnHandPage },
    },
  ],
};
