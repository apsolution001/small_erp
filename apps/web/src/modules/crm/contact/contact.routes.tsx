import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import { RequirePermission } from '@/core/permissions/RequirePermission';
import type { RouteHandle } from '@/core/layout/breadcrumbs';

/**
 * `/masters/contact-persons/*`, registered in core/router.tsx. Each page is lazy-loaded (its own chunk); each
 * route checks its permission (view / create / edit) and shows the 403 page without it.
 */
export const contactRoutes: RouteObject = {
  path: 'contact-persons',
  handle: { breadcrumb: SCREENS['crm.contact'].label } satisfies RouteHandle,
  element: <RequirePermission permission="crm.contact.view" />,
  children: [
    {
      index: true,
      lazy: { Component: async () => (await import('./ContactListPage')).ContactListPage },
    },
    {
      path: 'new',
      handle: { breadcrumb: 'New' } satisfies RouteHandle,
      element: <RequirePermission permission="crm.contact.create" />,
      children: [
        {
          index: true,
          lazy: { Component: async () => (await import('./ContactFormPage')).ContactCreatePage },
        },
      ],
    },
    {
      path: ':id',
      handle: { breadcrumb: 'Details' } satisfies RouteHandle,
      children: [
        {
          index: true,
          lazy: { Component: async () => (await import('./ContactViewPage')).ContactViewPage },
        },
        {
          path: 'edit',
          handle: { breadcrumb: 'Edit' } satisfies RouteHandle,
          element: <RequirePermission permission="crm.contact.edit" />,
          children: [
            {
              index: true,
              lazy: { Component: async () => (await import('./ContactFormPage')).ContactEditPage },
            },
          ],
        },
      ],
    },
  ],
};
