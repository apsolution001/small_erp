import { createBrowserRouter, redirect, type RouteObject } from 'react-router';
import { leadRoutes } from '@/modules/crm/lead/lead.routes';
import { contactRoutes } from '@/modules/crm/contact/contact.routes';
import { followUpRoutes } from '@/modules/crm/follow-up/follow-up.routes';
import { quotationRoutes } from '@/modules/sales/quotation/quotation.routes';
import { salesOrderRoutes } from '@/modules/sales/sales-order/sales-order.routes';
import { deliveryChallanRoutes } from '@/modules/sales/delivery-challan/delivery-challan.routes';
import { salesInvoiceRoutes } from '@/modules/sales/sales-invoice/sales-invoice.routes';
import { sentEmailsRoutes } from '@/modules/sales/invoice-email/sent-emails.routes';
import { salesReturnRoutes } from '@/modules/sales/sales-return/sales-return.routes';
import { purchaseOrderRoutes } from '@/modules/purchase/order/order.routes';
import { goodsReceiptRoutes } from '@/modules/purchase/receipt/receipt.routes';
import { purchaseBillRoutes } from '@/modules/purchase/bill/bill.routes';
import { purchaseReturnRoutes } from '@/modules/purchase/return/return.routes';
import { binRoutes } from '@/modules/inventory/bin/bin.routes';
import { openingStockRoutes } from '@/modules/inventory/opening-stock/opening-stock.routes';
import { stockAdjustmentRoutes } from '@/modules/inventory/adjustment/adjustment.routes';
import { stockTransferRoutes } from '@/modules/inventory/stock-transfer/stock-transfer.routes';
import { stockLedgerRoutes } from '@/modules/inventory/stock-ledger/stock-ledger.routes';
import { stockOnHandRoutes } from '@/modules/inventory/stock-on-hand/stock-on-hand.routes';
import { lowStockRoutes } from '@/modules/inventory/low-stock/low-stock.routes';
import { dailyProductionRoutes } from '@/modules/production/daily-production/daily-production.routes';
import { paymentRoutes } from '@/modules/accounts/payment/payment.routes';
import { receiptRoutes } from '@/modules/accounts/receipt/receipt.routes';
import { partyLedgerRoutes } from '@/modules/accounts/ledger/ledger.routes';
import { outstandingRoutes } from '@/modules/accounts/outstanding/outstanding.routes';
import { gstTdsRoutes } from '@/modules/accounts/gst-tds/gst-tds.routes';
import { customerRoutes } from '@/modules/masters/customer/customer.routes';
import { itemRoutes } from '@/modules/masters/item/item.routes';
import { paymentTermRoutes } from '@/modules/masters/payment-term/payment-term.routes';
import { shiftRoutes } from '@/modules/masters/shift/shift.routes';
import { projectRoutes } from '@/modules/masters/project/project.routes';
import { supplierRoutes } from '@/modules/masters/supplier/supplier.routes';
import { uomRoutes } from '@/modules/masters/uom/uom.routes';
import { warehouseRoutes } from '@/modules/masters/warehouse/warehouse.routes';
import { companySettingsRoutes } from '@/modules/settings/company/company.routes';
import { subscriptionRoutes } from '@/modules/settings/subscription/subscription.routes';
import { roleRoutes } from '@/modules/settings/roles/roles.routes';
import { userRoutes } from '@/modules/settings/users/users.routes';
import { platformRoutes } from '@/platform/platform.routes';
import { accountRoutes } from './account/account.routes';
import { whatsNewRoutes } from './announcements/whats-new.routes';
import { HOME_PATH } from './auth/auth-redirects';
import { AuthLayout } from './auth/AuthLayout';
import { ChangePasswordPage } from './auth/ChangePasswordPage';
import { SessionLoading } from './auth/components/SessionLoading';
import { GuestOnly } from './auth/GuestOnly';
import { LoginPage } from './auth/LoginPage';
import { RequireSession } from './auth/RequireSession';
import { ForgotPasswordPage } from './auth/ForgotPasswordPage';
import { SignupPage } from './auth/SignupPage';
import type { RouteHandle } from './layout/breadcrumbs';
import { AppLayout } from './layout/AppLayout';
import { HomePage } from './pages/HomePage';
import { NotFoundPage } from './pages/NotFoundPage';
import { RouteErrorPage } from './pages/RouteErrorPage';

/**
 * The route table. Each feature exports its routes (`<feature>.routes.tsx`, pages lazy-loaded so
 * every screen is its own chunk) and is added under its module group here; its menu entry is in
 * `layout/menu.ts`. A route's `handle.breadcrumb` is its breadcrumb label.
 *
 * Guards wrap the layouts, so nothing of a page renders before the session is known:
 * - `GuestOnly` (login, sign-up, forgot password): a logged-in user goes on to the app.
 * - `RequireSession passwordChangeRoute` (forced change password): logged in, even while the
 *   password must be changed. Otherwise `/change-password` redirects to `/account/security`.
 * - `RequireSession` (the app): logged in, and the password does not have to be changed.
 * - `RequirePermission` (inside a feature): the user's role allows the screen or action, else 403.
 *
 * `/platform/*` is the Cipherverse master admin area (`platform/platform.routes.tsx`): a separate
 * login, its own guards, layout and QueryClient, outside every organization guard above.
 */
export const routes: RouteObject[] = [
  {
    // Shown while a lazy page of the first URL loads, and when a page fails to render or load.
    HydrateFallback: SessionLoading,
    ErrorBoundary: RouteErrorPage,
    children: [
      // On the server `/` is the public website. Here (dev server, an old link inside the app) it
      // goes on to the dashboard.
      { index: true, loader: () => redirect(HOME_PATH) },
      // The master admin area: never inside the organization session guards.
      platformRoutes,
      {
        element: <GuestOnly />,
        children: [
          {
            element: <AuthLayout />,
            children: [
              { path: 'login', element: <LoginPage /> },
              { path: 'signup', element: <SignupPage /> },
              { path: 'forgot-password', element: <ForgotPasswordPage /> },
            ],
          },
        ],
      },
      {
        element: <RequireSession passwordChangeRoute />,
        children: [
          {
            element: <AuthLayout />,
            children: [{ path: 'change-password', element: <ChangePasswordPage /> }],
          },
        ],
      },
      {
        element: <RequireSession />,
        children: [
          {
            element: <AppLayout />,
            children: [
              { path: 'dashboard', element: <HomePage /> },
              accountRoutes,
              sentEmailsRoutes,
              whatsNewRoutes,
              {
                path: 'masters',
                handle: { breadcrumb: 'Masters', breadcrumbLink: false } satisfies RouteHandle,
                // `/masters` alone is not a page.
                children: [
                  { index: true, element: <NotFoundPage /> },
                  uomRoutes,
                  itemRoutes,
                  customerRoutes,
                  supplierRoutes,
                  contactRoutes,
                  paymentTermRoutes,
                  shiftRoutes,
                  warehouseRoutes,
                ],
              },
              {
                path: 'crm',
                handle: { breadcrumb: 'CRM', breadcrumbLink: false } satisfies RouteHandle,
                // `/crm` alone is not a page.
                children: [{ index: true, element: <NotFoundPage /> }, leadRoutes, followUpRoutes],
              },
              {
                path: 'sales',
                handle: { breadcrumb: 'Sales', breadcrumbLink: false } satisfies RouteHandle,
                // `/sales` alone is not a page.
                children: [
                  { index: true, element: <NotFoundPage /> },
                  quotationRoutes,
                  salesOrderRoutes,
                  deliveryChallanRoutes,
                  salesInvoiceRoutes,
                  salesReturnRoutes,
                ],
              },
              {
                path: 'purchase',
                handle: { breadcrumb: 'Purchase', breadcrumbLink: false } satisfies RouteHandle,
                // `/purchase` alone is not a page.
                children: [
                  { index: true, element: <NotFoundPage /> },
                  purchaseOrderRoutes,
                  goodsReceiptRoutes,
                  purchaseBillRoutes,
                  purchaseReturnRoutes,
                ],
              },
              {
                path: 'inventory',
                handle: { breadcrumb: 'Inventory', breadcrumbLink: false } satisfies RouteHandle,
                // `/inventory` alone is not a page.
                children: [
                  { index: true, element: <NotFoundPage /> },
                  binRoutes,
                  openingStockRoutes,
                  stockAdjustmentRoutes,
                  stockTransferRoutes,
                  stockLedgerRoutes,
                  stockOnHandRoutes,
                  lowStockRoutes,
                ],
              },
              // Projects is its own menu group with one screen: `/projects` is its list.
              projectRoutes,
              {
                path: 'production',
                handle: { breadcrumb: 'Production', breadcrumbLink: false } satisfies RouteHandle,
                // `/production` alone is not a page.
                children: [{ index: true, element: <NotFoundPage /> }, dailyProductionRoutes],
              },
              {
                path: 'accounts',
                handle: { breadcrumb: 'Accounts', breadcrumbLink: false } satisfies RouteHandle,
                // `/accounts` alone is not a page.
                children: [
                  { index: true, element: <NotFoundPage /> },
                  receiptRoutes,
                  paymentRoutes,
                  partyLedgerRoutes,
                  outstandingRoutes,
                  gstTdsRoutes,
                ],
              },
              {
                path: 'settings',
                handle: { breadcrumb: 'Settings', breadcrumbLink: false } satisfies RouteHandle,
                // `/settings` alone is not a page.
                children: [
                  { index: true, element: <NotFoundPage /> },
                  companySettingsRoutes,
                  subscriptionRoutes,
                  userRoutes,
                  roleRoutes,
                ],
              },
              { path: '*', element: <NotFoundPage /> },
            ],
          },
        ],
      },
    ],
  },
];

export const router = createBrowserRouter(routes);
