import type { RouteObject } from 'react-router';
import type { RouteHandle } from '@/core/layout/breadcrumbs';
import { RequirePermission } from '@/core/permissions/RequirePermission';

/**
 * `/sent-emails`, opened from the avatar menu and registered in core/router.tsx. Behind
 * `sales.invoice.view` (the 403 page without it): it shows nothing but invoices.
 */
export const sentEmailsRoutes: RouteObject = {
  path: 'sent-emails',
  handle: { breadcrumb: 'Sent emails' } satisfies RouteHandle,
  element: <RequirePermission permission="sales.invoice.view" />,
  children: [
    {
      index: true,
      lazy: { Component: async () => (await import('./SentEmailsPage')).SentEmailsPage },
    },
  ],
};
