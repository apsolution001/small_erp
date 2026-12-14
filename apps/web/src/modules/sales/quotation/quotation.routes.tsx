import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import type { RouteHandle } from '@/core/layout/breadcrumbs';
import { RequirePermission } from '@/core/permissions/RequirePermission';

/**
 * `/sales/quotations/*`, registered in core/router.tsx. Each page is lazy-loaded (its own chunk);
 * each route checks its permission (view / create / edit) and shows the 403 page without it.
 */
export const quotationRoutes: RouteObject = {
  path: 'quotations',
  handle: { breadcrumb: SCREENS['sales.quotation'].label } satisfies RouteHandle,
  element: <RequirePermission permission="sales.quotation.view" />,
  children: [
    {
      index: true,
      lazy: {
        Component: async () => (await import('./QuotationListPage')).QuotationListPage,
      },
    },
    {
      path: 'new',
      handle: { breadcrumb: 'New' } satisfies RouteHandle,
      element: <RequirePermission permission="sales.quotation.create" />,
      children: [
        {
          index: true,
          lazy: {
            Component: async () => (await import('./QuotationFormPage')).QuotationCreatePage,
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
            Component: async () => (await import('./QuotationViewPage')).QuotationViewPage,
          },
        },
        {
          path: 'edit',
          handle: { breadcrumb: 'Edit' } satisfies RouteHandle,
          element: <RequirePermission permission="sales.quotation.edit" />,
          children: [
            {
              index: true,
              lazy: {
                Component: async () => (await import('./QuotationFormPage')).QuotationEditPage,
              },
            },
          ],
        },
      ],
    },
  ],
};
