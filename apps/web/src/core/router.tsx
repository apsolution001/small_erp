import { createBrowserRouter, type RouteObject } from 'react-router';
import { AuthLayout } from './auth/AuthLayout';
import { ChangePasswordPage } from './auth/ChangePasswordPage';
import { GuestOnly } from './auth/GuestOnly';
import { LoginPage } from './auth/LoginPage';
import { RequireSession } from './auth/RequireSession';
import { SignupPage } from './auth/SignupPage';
import { AppLayout } from './layout/AppLayout';
import { HomePage } from './pages/HomePage';
import { NotFoundPage } from './pages/NotFoundPage';

/**
 * The route table. Each module adds its pages under the `AppLayout` route, lazy-loaded so every
 * module is its own chunk:
 *   { path: 'masters/items', lazy: () => import('@/modules/masters/item/routes') }
 *
 * Guards wrap the layouts, so nothing of a page renders before the session is known:
 * - `GuestOnly` (login, sign-up): a logged-in user goes on to the app.
 * - `RequireSession passwordChangeRoute` (change password): logged in, even while the password
 *   must be changed.
 * - `RequireSession` (the app): logged in, and the password does not have to be changed.
 */
export const routes: RouteObject[] = [
  {
    element: <GuestOnly />,
    children: [
      {
        element: <AuthLayout />,
        children: [
          { path: 'login', element: <LoginPage /> },
          { path: 'signup', element: <SignupPage /> },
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
          { index: true, element: <HomePage /> },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
];

export const router = createBrowserRouter(routes);
