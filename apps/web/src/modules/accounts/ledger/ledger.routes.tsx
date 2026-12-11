import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import type { RouteHandle } from '@/core/layout/breadcrumbs';
import { RequirePermission } from '@/core/permissions/RequirePermission';

/** `/accounts/ledger`: one lazy-loaded report page behind `accounts.ledger.view`. */
export const partyLedgerRoutes: RouteObject = {
  path: 'ledger',
  handle: { breadcrumb: SCREENS['accounts.ledger'].label } satisfies RouteHandle,
  element: <RequirePermission permission="accounts.ledger.view" />,
  children: [
    {
      index: true,
      lazy: { Component: async () => (await import('./PartyLedgerPage')).PartyLedgerPage },
    },
  ],
};
