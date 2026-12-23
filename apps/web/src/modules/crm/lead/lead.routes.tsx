import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import type { RouteHandle } from '@/core/layout/breadcrumbs';
import { RequirePermission } from '@/core/permissions/RequirePermission';

/**
 * `/crm/leads/*`, registered in core/router.tsx: the list, the pipeline board, New, View, Edit and
 * Convert. Each page is lazy-loaded (its own chunk); each route checks its permission and shows
 * the 403 page without it. Convert needs both `crm.lead.edit` and `masters.customer.create` (it
 * creates a customer).
 */
export const leadRoutes: RouteObject = {
  path: 'leads',
  handle: { breadcrumb: SCREENS['crm.lead'].label } satisfies RouteHandle,
  element: <RequirePermission permission="crm.lead.view" />,
  children: [
    {
      index: true,
      lazy: { Component: async () => (await import('./LeadListPage')).LeadListPage },
    },
    {
      path: 'board',
      handle: { breadcrumb: 'Board' } satisfies RouteHandle,
      lazy: { Component: async () => (await import('./board/LeadBoardPage')).LeadBoardPage },
    },
    {
      path: 'new',
      handle: { breadcrumb: 'New' } satisfies RouteHandle,
      element: <RequirePermission permission="crm.lead.create" />,
      children: [
        {
          index: true,
          lazy: { Component: async () => (await import('./LeadFormPage')).LeadCreatePage },
        },
      ],
    },
    {
      path: ':id',
      handle: { breadcrumb: 'Details' } satisfies RouteHandle,
      children: [
        {
          index: true,
          lazy: { Component: async () => (await import('./LeadViewPage')).LeadViewPage },
        },
        {
          path: 'edit',
          handle: { breadcrumb: 'Edit' } satisfies RouteHandle,
          element: <RequirePermission permission="crm.lead.edit" />,
          children: [
            {
              index: true,
              lazy: { Component: async () => (await import('./LeadFormPage')).LeadEditPage },
            },
          ],
        },
        {
          path: 'convert',
          handle: { breadcrumb: 'Convert to customer' } satisfies RouteHandle,
          element: <RequirePermission permission="crm.lead.edit" />,
          children: [
            {
              element: <RequirePermission permission="masters.customer.create" />,
              children: [
                {
                  index: true,
                  lazy: {
                    Component: async () => (await import('./LeadConvertPage')).LeadConvertPage,
                  },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
};
