import { SCREENS } from '@erp/shared';
import type { RouteObject } from 'react-router';
import type { RouteHandle } from '@/core/layout/breadcrumbs';
import { NotFoundPage } from '@/core/pages/NotFoundPage';
import { RequirePermission } from '@/core/permissions/RequirePermission';

/**
 * `/sales/invoices/*`, registered in core/router.tsx. Not built yet: every page answers "not found"
 * (the menu entry stays hidden, `built: false`). Building the screen replaces the children with
 * its lazy pages (copy `sales/quotation/quotation.routes.tsx`); the export name and path stay.
 */
export const salesInvoiceRoutes: RouteObject = {
  path: 'invoices',
  handle: { breadcrumb: SCREENS['sales.invoice'].label } satisfies RouteHandle,
  element: <RequirePermission permission="sales.invoice.view" />,
  children: [{ index: true, element: <NotFoundPage /> }],
};
