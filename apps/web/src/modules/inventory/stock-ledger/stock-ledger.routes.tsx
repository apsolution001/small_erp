import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import type { RouteHandle } from '@/core/layout/breadcrumbs';
import { RequirePermission } from '@/core/permissions/RequirePermission';

/**
 * `/inventory/stock-ledger`, registered in core/router.tsx. One lazy-loaded report page behind
 * `inventory.stockLedger.view` (the 403 page without it).
 */
export const stockLedgerRoutes: RouteObject = {
  path: 'stock-ledger',
  handle: { breadcrumb: SCREENS['inventory.stockLedger'].label } satisfies RouteHandle,
  element: <RequirePermission permission="inventory.stockLedger.view" />,
  children: [
    {
      index: true,
      lazy: { Component: async () => (await import('./StockLedgerPage')).StockLedgerPage },
    },
  ],
};
