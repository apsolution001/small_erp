import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import type { RouteHandle } from '@/core/layout/breadcrumbs';
import { RequirePermission } from '@/core/permissions/RequirePermission';

/** `/accounts/gst-tds`: one lazy-loaded report page behind `accounts.gstTds.view`. */
export const gstTdsRoutes: RouteObject = {
  path: 'gst-tds',
  handle: { breadcrumb: SCREENS['accounts.gstTds'].label } satisfies RouteHandle,
  element: <RequirePermission permission="accounts.gstTds.view" />,
  children: [
    {
      index: true,
      lazy: { Component: async () => (await import('./GstTdsPage')).GstTdsPage },
    },
  ],
};
