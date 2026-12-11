import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import type { RouteHandle } from '@/core/layout/breadcrumbs';
import { RequirePermission } from '@/core/permissions/RequirePermission';

/**
 * `/production/daily-production/*`, registered in core/router.tsx. Each page is lazy-loaded (its
 * own chunk); each route checks its permission (view / create / edit) and shows the 403 page
 * without it. Copy to New is the New page with `?copyFrom=<id>` (needs create).
 */
export const dailyProductionRoutes: RouteObject = {
  path: 'daily-production',
  handle: { breadcrumb: SCREENS['production.dailyProduction'].label } satisfies RouteHandle,
  element: <RequirePermission permission="production.dailyProduction.view" />,
  children: [
    {
      index: true,
      lazy: {
        Component: async () => (await import('./DailyProductionListPage')).DailyProductionListPage,
      },
    },
    {
      path: 'new',
      handle: { breadcrumb: 'New' } satisfies RouteHandle,
      element: <RequirePermission permission="production.dailyProduction.create" />,
      children: [
        {
          index: true,
          lazy: {
            Component: async () =>
              (await import('./DailyProductionFormPage')).DailyProductionCreatePage,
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
            Component: async () =>
              (await import('./DailyProductionViewPage')).DailyProductionViewPage,
          },
        },
        {
          path: 'edit',
          handle: { breadcrumb: 'Edit' } satisfies RouteHandle,
          element: <RequirePermission permission="production.dailyProduction.edit" />,
          children: [
            {
              index: true,
              lazy: {
                Component: async () =>
                  (await import('./DailyProductionFormPage')).DailyProductionEditPage,
              },
            },
          ],
        },
      ],
    },
  ],
};
