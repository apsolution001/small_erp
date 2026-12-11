import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import type { RouteHandle } from '@/core/layout/breadcrumbs';
import { RequirePermission } from '@/core/permissions/RequirePermission';

/**
 * `/sales/invoices/*`, registered in core/router.tsx. Each page is lazy-loaded (its own chunk);
 * each route checks its permission (view / create / edit) and shows the 403 page without it.
 * `new?deliveryChallanId=…` opens the form filled from that challan.
 */
export const salesInvoiceRoutes: RouteObject = {
  path: 'invoices',
  handle: { breadcrumb: SCREENS['sales.invoice'].label } satisfies RouteHandle,
  element: <RequirePermission permission="sales.invoice.view" />,
  children: [
    {
      index: true,
      lazy: {
        Component: async () => (await import('./SalesInvoiceListPage')).SalesInvoiceListPage,
      },
    },
    {
      path: 'new',
      handle: { breadcrumb: 'New' } satisfies RouteHandle,
      element: <RequirePermission permission="sales.invoice.create" />,
      children: [
        {
          index: true,
          lazy: {
            Component: async () => (await import('./SalesInvoiceFormPage')).SalesInvoiceCreatePage,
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
            Component: async () => (await import('./SalesInvoiceViewPage')).SalesInvoiceViewPage,
          },
        },
        {
          path: 'edit',
          handle: { breadcrumb: 'Edit' } satisfies RouteHandle,
          element: <RequirePermission permission="sales.invoice.edit" />,
          children: [
            {
              index: true,
              lazy: {
                Component: async () =>
                  (await import('./SalesInvoiceFormPage')).SalesInvoiceEditPage,
              },
            },
          ],
        },
      ],
    },
  ],
};
