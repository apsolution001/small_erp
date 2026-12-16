import { CircleAlert } from 'lucide-react';
import { Outlet } from 'react-router';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Separator } from '@/components/ui/separator';
import { SidebarInset, SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { isApiError } from '../api/api-error';
import { useAuthenticatedSession } from '../auth/session-context';
import { useLogout } from '../auth/auth.api';
import { UNEXPECTED_ERROR_MESSAGE } from '../forms/server-errors';
import { AnnouncementBanners } from './AnnouncementBanners';
import { AppBreadcrumbs } from './AppBreadcrumbs';
import { AppSidebar } from './AppSidebar';
import { SubscriptionBanner } from './SubscriptionBanner';
import { UserMenu } from './UserMenu';

/**
 * The logged-in app frame (shadcn sidebar layout): sidebar menu, a header with the sidebar toggle,
 * breadcrumb and user menu, then the page. `TooltipProvider` is required by the sidebar's
 * collapsed-mode tooltips (and any tooltip inside a page).
 */
export function AppLayout() {
  const logout = useLogout();
  const session = useAuthenticatedSession();

  return (
    <TooltipProvider>
      <SidebarProvider>
        <AppSidebar />
        <SidebarInset>
          <header className="flex h-16 shrink-0 items-center gap-2 px-4">
            <SidebarTrigger />
            <Separator orientation="vertical" className="data-[orientation=vertical]:h-4" />
            <AppBreadcrumbs />
            <div className="ml-auto">
              <UserMenu
                loggingOut={logout.isPending}
                onLogout={() => {
                  logout.mutate();
                }}
              />
            </div>
          </header>
          {/* SidebarInset is the <main> landmark. */}
          <div className="flex flex-1 flex-col gap-4 p-4 pt-0">
            {logout.isError && (
              <Alert variant="destructive">
                <CircleAlert />
                <AlertDescription>
                  {isApiError(logout.error) ? logout.error.message : UNEXPECTED_ERROR_MESSAGE}
                </AlertDescription>
              </Alert>
            )}
            <AnnouncementBanners />
            <SubscriptionBanner subscription={session.subscription} />
            <Outlet />
          </div>
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  );
}
