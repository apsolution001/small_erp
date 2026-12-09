import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import { RequirePermission } from '@/core/permissions/RequirePermission';
import type { RouteHandle } from '@/core/layout/breadcrumbs';

/**
 * `/crm/opportunities/*`, registered in core/router.tsx: the list, the pipeline board, New, View
 * and Edit. Each page is lazy-loaded (its own chunk); each route checks its permission and shows
 * the 403 page without it.
 */
export const opportunityRoutes: RouteObject = {
  path: 'opportunities',
  handle: { breadcrumb: SCREENS['crm.opportunity'].label } satisfies RouteHandle,
  element: <RequirePermission permission="crm.opportunity.view" />,
  children: [
    {
      index: true,
      lazy: {
        Component: async () => (await import('./OpportunityListPage')).OpportunityListPage,
      },
    },
    {
      path: 'board',
      handle: { breadcrumb: 'Board' } satisfies RouteHandle,
      lazy: {
        Component: async () => (await import('./OpportunityBoardPage')).OpportunityBoardPage,
      },
    },
    {
      path: 'new',
      handle: { breadcrumb: 'New' } satisfies RouteHandle,
      element: <RequirePermission permission="crm.opportunity.create" />,
      children: [
        {
          index: true,
          lazy: {
            Component: async () => (await import('./OpportunityFormPage')).OpportunityCreatePage,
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
          lazy: {
            Component: async () => (await import('./OpportunityViewPage')).OpportunityViewPage,
          },
        },
        {
          path: 'edit',
          handle: { breadcrumb: 'Edit' } satisfies RouteHandle,
          element: <RequirePermission permission="crm.opportunity.edit" />,
          children: [
            {
              index: true,
              lazy: {
                Component: async () => (await import('./OpportunityFormPage')).OpportunityEditPage,
              },
            },
          ],
        },
      ],
    },
  ],
};
