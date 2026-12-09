import { Link, useLocation } from 'react-router';
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from '@/components/ui/sidebar';
import { useAuthenticatedSession } from '../auth/session-context';
import { HOME_MENU_ITEM, isMenuPathActive, visibleMenu } from './menu';

/**
 * The app's sidebar (shadcn Sidebar): collapses to icons on desktop and opens as a sheet on mobile.
 * Shows only built screens the user may view (`menu.ts`).
 */
export function AppSidebar() {
  const session = useAuthenticatedSession();
  const { pathname } = useLocation();
  const { isMobile, setOpenMobile } = useSidebar();
  const groups = visibleMenu(session);
  // On mobile the sidebar is a sheet: close it once a page is chosen.
  const closeOnMobile = () => {
    if (isMobile) setOpenMobile(false);
  };

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild tooltip="Small ERP">
              <Link to="/" onClick={closeOnMobile}>
                <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-sidebar-primary font-heading text-sm font-semibold text-sidebar-primary-foreground">
                  SE
                </div>
                <div className="flex flex-col leading-tight">
                  <span className="font-heading font-semibold">Small ERP</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {session.company.name}
                  </span>
                </div>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton
                  asChild
                  isActive={isMenuPathActive(pathname, HOME_MENU_ITEM.path)}
                  tooltip={HOME_MENU_ITEM.label}
                >
                  <Link to={HOME_MENU_ITEM.path} onClick={closeOnMobile}>
                    <HOME_MENU_ITEM.icon />
                    <span>{HOME_MENU_ITEM.label}</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        {groups.map((group) => (
          <SidebarGroup key={group.id}>
            <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {group.items.map((item) => (
                  <SidebarMenuItem key={item.screen}>
                    <SidebarMenuButton
                      asChild
                      isActive={isMenuPathActive(pathname, item.path)}
                      tooltip={item.label}
                    >
                      <Link to={item.path} onClick={closeOnMobile}>
                        <item.icon />
                        <span>{item.label}</span>
                      </Link>
                    </SidebarMenuButton>
                    {item.useBadge && <MenuBadge useCount={item.useBadge} />}
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>
      <SidebarRail />
    </Sidebar>
  );
}

/** A count next to a menu entry (e.g. low-stock items); nothing when 0 or unknown. */
function MenuBadge({ useCount }: { useCount: () => number | undefined }) {
  const count = useCount();
  if (count === undefined || count === 0) return null;
  return <SidebarMenuBadge aria-label={`${String(count)} to check`}>{count}</SidebarMenuBadge>;
}
