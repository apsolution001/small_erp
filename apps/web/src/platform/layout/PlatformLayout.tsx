import { Outlet } from 'react-router';
import { Separator } from '@/components/ui/separator';
import { SidebarInset, SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { AppBreadcrumbs } from '@/core/layout/AppBreadcrumbs';
import { usePlatformLogout } from '../auth/platform-auth.api';
import { PlatformSidebar } from './PlatformSidebar';
import { PlatformUserMenu } from './PlatformUserMenu';

/**
 * The master admin frame (shadcn sidebar layout), separate from the organization app's frame:
 * its own sidebar and user menu, the shared route-based breadcrumb, then the page.
 */
export function PlatformLayout() {
  const logout = usePlatformLogout();

  return (
    <TooltipProvider>
      <SidebarProvider>
        <PlatformSidebar />
        <SidebarInset>
          <header className="flex h-16 shrink-0 items-center gap-2 px-4">
            <SidebarTrigger />
            <Separator orientation="vertical" className="data-[orientation=vertical]:h-4" />
            <AppBreadcrumbs />
            <div className="ml-auto">
              <PlatformUserMenu
                loggingOut={logout.isPending}
                onLogout={() => {
                  logout.mutate();
                }}
              />
            </div>
          </header>
          {/* SidebarInset is the <main> landmark. */}
          <div className="flex flex-1 flex-col gap-4 p-4 pt-0">
            <FormAlert
              message={logout.isError ? serverFormErrors(logout.error, { fields: [] }).form : null}
            />
            <Outlet />
          </div>
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  );
}
