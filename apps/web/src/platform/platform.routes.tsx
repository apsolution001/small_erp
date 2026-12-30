import type { RouteObject } from 'react-router';
import { AuthLayout } from '@/core/auth/AuthLayout';
import type { RouteHandle } from '@/core/layout/breadcrumbs';
import { announcementRoutes } from './announcements/announcements.routes';
import { PlatformGuestOnly } from './auth/PlatformGuestOnly';
import {
  RequirePlatformSession,
  RequirePlatformSessionForPasswordChange,
} from './auth/RequirePlatformSession';
import { PlatformRoot } from './PlatformRoot';
import { teamRoutes } from './team/team.routes';

/**
 * `/platform/*`: the Cipherverse team's master admin area, registered in `core/router.tsx` beside
 * (not inside) the organization app. Its own QueryClient (`PlatformRoot`), its own login and
 * guards, its own layout; pages are lazy-loaded, so organization users never download them.
 *
 * - `PlatformGuestOnly`: `/platform/login`; a logged-in team member goes on to the app.
 * - `RequirePlatformSessionForPasswordChange`: `/platform/change-password`, forced while the
 *   temporary password is in use.
 * - `RequirePlatformSession`: everything else.
 */
export const platformRoutes: RouteObject = {
  path: 'platform',
  element: <PlatformRoot />,
  children: [
    {
      element: <PlatformGuestOnly />,
      children: [
        {
          element: <AuthLayout />,
          children: [
            {
              path: 'login',
              lazy: {
                Component: async () => (await import('./auth/PlatformLoginPage')).PlatformLoginPage,
              },
            },
          ],
        },
      ],
    },
    {
      element: <RequirePlatformSessionForPasswordChange />,
      children: [
        {
          element: <AuthLayout />,
          children: [
            {
              path: 'change-password',
              lazy: {
                Component: async () =>
                  (await import('./auth/PlatformChangePasswordPage')).PlatformChangePasswordPage,
              },
            },
          ],
        },
      ],
    },
    {
      element: <RequirePlatformSession />,
      children: [
        {
          lazy: {
            Component: async () => (await import('./layout/PlatformLayout')).PlatformLayout,
          },
          children: [
            {
              index: true,
              lazy: {
                Component: async () =>
                  (await import('./dashboard/PlatformDashboardPage')).PlatformDashboardPage,
              },
            },
            {
              path: 'organizations',
              handle: { breadcrumb: 'Organizations' } satisfies RouteHandle,
              children: [
                {
                  index: true,
                  lazy: {
                    Component: async () =>
                      (await import('./organizations/OrganizationListPage')).OrganizationListPage,
                  },
                },
                {
                  path: 'new',
                  handle: { breadcrumb: 'Create' } satisfies RouteHandle,
                  lazy: {
                    Component: async () =>
                      (await import('./organizations/CreateOrganizationPage'))
                        .CreateOrganizationPage,
                  },
                },
                {
                  path: ':id',
                  handle: { breadcrumb: 'Details' } satisfies RouteHandle,
                  children: [
                    {
                      index: true,
                      lazy: {
                        Component: async () =>
                          (await import('./organizations/OrganizationViewPage'))
                            .OrganizationViewPage,
                      },
                    },
                    {
                      path: 'payments/new',
                      handle: { breadcrumb: 'Record payment' } satisfies RouteHandle,
                      lazy: {
                        Component: async () =>
                          (await import('./organizations/RecordPaymentPage')).RecordPaymentPage,
                      },
                    },
                  ],
                },
              ],
            },
            {
              path: 'payments',
              handle: { breadcrumb: 'Payments' } satisfies RouteHandle,
              lazy: {
                Component: async () => (await import('./payments/PaymentListPage')).PaymentListPage,
              },
            },
            {
              path: 'due',
              handle: { breadcrumb: 'Due' } satisfies RouteHandle,
              lazy: {
                Component: async () => (await import('./due/DueListPage')).DueListPage,
              },
            },
            {
              path: 'login-audit',
              handle: { breadcrumb: 'Login audit' } satisfies RouteHandle,
              lazy: {
                Component: async () =>
                  (await import('./login-audit/LoginAuditPage')).LoginAuditPage,
              },
            },
            {
              path: 'activity',
              handle: { breadcrumb: 'Team activity' } satisfies RouteHandle,
              lazy: {
                Component: async () => (await import('./activity/ActivityPage')).ActivityPage,
              },
            },
            announcementRoutes,
            teamRoutes,
            {
              path: 'email-settings',
              handle: { breadcrumb: 'Email settings' } satisfies RouteHandle,
              lazy: {
                Component: async () =>
                  (await import('./email-settings/EmailSettingsPage')).EmailSettingsPage,
              },
            },
            {
              path: 'billing-settings',
              handle: { breadcrumb: 'Billing settings' } satisfies RouteHandle,
              lazy: {
                Component: async () =>
                  (await import('./billing-settings/BillingSettingsPage')).BillingSettingsPage,
              },
            },
            {
              path: '*',
              lazy: {
                Component: async () =>
                  (await import('./layout/PlatformNotFoundPage')).PlatformNotFoundPage,
              },
            },
          ],
        },
      ],
    },
  ],
};
