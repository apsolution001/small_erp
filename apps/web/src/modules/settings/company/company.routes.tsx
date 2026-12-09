import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import type { RouteHandle } from '@/core/layout/breadcrumbs';
import { RequirePermission } from '@/core/permissions/RequirePermission';

/**
 * `/settings/company/*`, registered in core/router.tsx. One record (the session's company), so
 * there is no list and no id in the URL: the View page and its Edit form. Each page is lazy-loaded
 * and each route checks its permission, showing the 403 page without it.
 */
export const companySettingsRoutes: RouteObject = {
  path: 'company',
  handle: { breadcrumb: SCREENS['masters.company'].label } satisfies RouteHandle,
  element: <RequirePermission permission="masters.company.view" />,
  children: [
    {
      index: true,
      lazy: {
        Component: async () => (await import('./CompanySettingsViewPage')).CompanySettingsViewPage,
      },
    },
    {
      path: 'edit',
      handle: { breadcrumb: 'Edit' } satisfies RouteHandle,
      element: <RequirePermission permission="masters.company.edit" />,
      children: [
        {
          index: true,
          lazy: {
            Component: async () =>
              (await import('./CompanySettingsFormPage')).CompanySettingsEditPage,
          },
        },
      ],
    },
  ],
};
