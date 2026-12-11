import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import { RequirePermission } from '@/core/permissions/RequirePermission';
import type { RouteHandle } from '@/core/layout/breadcrumbs';

/**
 * `/projects/*` (its own menu group). Each page is lazy-loaded (its own chunk); each route checks
 * its permission (view / create / edit) and shows the 403 page without it.
 */
export const projectRoutes: RouteObject = {
  path: 'projects',
  handle: { breadcrumb: SCREENS['projects.project'].label } satisfies RouteHandle,
  element: <RequirePermission permission="projects.project.view" />,
  children: [
    {
      index: true,
      lazy: { Component: async () => (await import('./ProjectListPage')).ProjectListPage },
    },
    {
      path: 'new',
      handle: { breadcrumb: 'New' } satisfies RouteHandle,
      element: <RequirePermission permission="projects.project.create" />,
      children: [
        {
          index: true,
          lazy: { Component: async () => (await import('./ProjectFormPage')).ProjectCreatePage },
        },
      ],
    },
    {
      path: ':id',
      handle: { breadcrumb: 'Details' } satisfies RouteHandle,
      children: [
        {
          index: true,
          lazy: { Component: async () => (await import('./ProjectViewPage')).ProjectViewPage },
        },
        {
          path: 'edit',
          handle: { breadcrumb: 'Edit' } satisfies RouteHandle,
          element: <RequirePermission permission="projects.project.edit" />,
          children: [
            {
              index: true,
              lazy: {
                Component: async () => (await import('./ProjectFormPage')).ProjectEditPage,
              },
            },
          ],
        },
      ],
    },
  ],
};
