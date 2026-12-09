import type { ReactNode } from 'react';
import { Outlet } from 'react-router';

/**
 * Frame of the login, sign-up and change-password pages: one centred column, no app header
 * (the shadcn login block layout). Renders `children` when given, else the route's page.
 */
export function AuthLayout({ children }: { children?: ReactNode }) {
  return (
    <div className="flex min-h-svh w-full items-center justify-center p-6 md:p-10">
      <div className="w-full max-w-sm">{children ?? <Outlet />}</div>
    </div>
  );
}
