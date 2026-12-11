import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import type { RouteHandle } from '@/core/layout/breadcrumbs';
import { RequirePermission } from '@/core/permissions/RequirePermission';

/** `/accounts/outstanding`: one lazy-loaded report page behind `accounts.outstanding.view`. */
export const outstandingRoutes: RouteObject = {
  path: 'outstanding',
  handle: { breadcrumb: SCREENS['accounts.outstanding'].label } satisfies RouteHandle,
  element: <RequirePermission permission="accounts.outstanding.view" />,
  children: [
    {
      index: true,
      lazy: { Component: async () => (await import('./OutstandingPage')).OutstandingPage },
    },
  ],
};
