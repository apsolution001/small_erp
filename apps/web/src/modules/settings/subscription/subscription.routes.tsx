import type { RouteObject } from 'react-router';
import type { RouteHandle } from '@/core/layout/breadcrumbs';
import { RequirePermission } from '@/core/permissions/RequirePermission';

/**
 * `/settings/subscription/*`, registered in core/router.tsx. One record (the session's company),
 * so there is no list and no id in the URL: the View page and "Choose a plan" (which needs the
 * edit permission). Pages are lazy-loaded and the routes check their permission, showing the 403
 * page without it.
 */
export const subscriptionRoutes: RouteObject = {
  path: 'subscription',
  handle: { breadcrumb: 'Subscription' } satisfies RouteHandle,
  element: <RequirePermission permission="masters.company.view" />,
  children: [
    {
      index: true,
      lazy: {
        Component: async () => (await import('./SubscriptionViewPage')).SubscriptionViewPage,
      },
    },
    {
      path: 'choose-plan',
      handle: { breadcrumb: 'Choose a plan' } satisfies RouteHandle,
      element: <RequirePermission permission="masters.company.edit" />,
      children: [
        {
          index: true,
          lazy: {
            Component: async () => (await import('./ChoosePlanPage')).ChoosePlanPage,
          },
        },
      ],
    },
  ],
};
