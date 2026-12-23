import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import { RequirePermission } from '@/core/permissions/RequirePermission';
import type { RouteHandle } from '@/core/layout/breadcrumbs';

/**
 * `/masters/shifts/*`. Each page is lazy-loaded (its own chunk); each route checks its
 * permission (view / create / edit) and shows the 403 page without it.
 */
export const shiftRoutes: RouteObject = {
  path: 'shifts',
  handle: { breadcrumb: SCREENS['masters.shift'].label } satisfies RouteHandle,
  element: <RequirePermission permission="masters.shift.view" />,
  children: [
    {
      index: true,
      lazy: {
        Component: async () => (await import('./ShiftListPage')).ShiftListPage,
      },
    },
    {
      path: 'new',
      handle: { breadcrumb: 'New' } satisfies RouteHandle,
      element: <RequirePermission permission="masters.shift.create" />,
      children: [
        {
          index: true,
          lazy: {
            Component: async () => (await import('./ShiftFormPage')).ShiftCreatePage,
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
            Component: async () => (await import('./ShiftViewPage')).ShiftViewPage,
          },
        },
        {
          path: 'edit',
          handle: { breadcrumb: 'Edit' } satisfies RouteHandle,
          element: <RequirePermission permission="masters.shift.edit" />,
          children: [
            {
              index: true,
              lazy: {
                Component: async () => (await import('./ShiftFormPage')).ShiftEditPage,
              },
            },
          ],
        },
      ],
    },
  ],
};
