import { useState } from 'react';
import { Link, useLocation } from 'react-router';
import { ChevronRight } from 'lucide-react';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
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
import {
  activeMenuGroup,
  HOME_MENU_ITEM,
  isMenuPathActive,
  visibleMenu,
  type MenuGroupId,
  type VisibleMenuItem,
} from './menu';
import { SidebarCompanyMark } from './SidebarCompanyMark';

/**
 * The app's sidebar (shadcn Sidebar): collapses to icons on desktop and opens as a sheet on mobile.
 * Shows only built screens the user may view (`menu.ts`).
 *
 * Menu groups are an accordion: at most one is open. The group of the current page opens on load
 * and whenever navigation moves to another group; clicking the open group's label closes it. In
 * desktop icon mode the labels are hidden, so every group shows open to keep all icons reachable.
 * Owner choice: the groups have no vertical padding, so closed groups sit close together.
 */
export function AppSidebar() {
  const session = useAuthenticatedSession();
  const { pathname } = useLocation();
  const { isMobile, setOpenMobile, state } = useSidebar();
  const groups = visibleMenu(session);
  const iconMode = state === 'collapsed' && !isMobile;

  const activeGroup = activeMenuGroup(groups, pathname);
  const [openGroup, setOpenGroup] = useState<MenuGroupId | null>(activeGroup);
  const [prevActiveGroup, setPrevActiveGroup] = useState<MenuGroupId | null>(activeGroup);
  // Navigation moved to another group: open it (adjusting state during render, no effect needed).
  if (activeGroup !== prevActiveGroup) {
    setPrevActiveGroup(activeGroup);
    setOpenGroup(activeGroup);
  }

  // On mobile the sidebar is a sheet: close it once a page is chosen.
  const closeOnMobile = () => {
    if (isMobile) setOpenMobile(false);
  };

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild tooltip="SAKH">
              <Link to={HOME_MENU_ITEM.path} onClick={closeOnMobile}>
                <SidebarCompanyMark company={session.company} />
                <div className="flex flex-col leading-tight">
                  <span className="font-heading font-semibold">SAKH</span>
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
        {groups.map((group) => {
          const [onlyItem, ...moreItems] = group.items;
          // Owner: a group with a single screen shows that screen directly, with no group heading.
          return onlyItem && moreItems.length === 0 ? (
            <SidebarGroup key={group.id} className="py-0">
              <SidebarGroupContent>
                <SidebarMenu>
                  <MenuLink item={onlyItem} pathname={pathname} onNavigate={closeOnMobile} />
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          ) : (
            <Collapsible
              key={group.id}
              asChild
              open={iconMode || openGroup === group.id}
              onOpenChange={(open) => {
                // The hidden labels of icon mode must not change the remembered open group.
                if (!iconMode) setOpenGroup(open ? group.id : null);
              }}
              className="group/collapsible"
            >
              <SidebarGroup className="py-0">
                <SidebarGroupLabel
                  asChild
                  className="w-full hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                >
                  <CollapsibleTrigger>
                    {group.label}
                    <ChevronRight className="ml-auto transition-transform group-data-[state=open]/collapsible:rotate-90" />
                  </CollapsibleTrigger>
                </SidebarGroupLabel>
                <CollapsibleContent>
                  <SidebarGroupContent>
                    <SidebarMenu>
                      {group.items.map((item) => (
                        <MenuLink
                          key={item.path}
                          item={item}
                          pathname={pathname}
                          onNavigate={closeOnMobile}
                        />
                      ))}
                    </SidebarMenu>
                  </SidebarGroupContent>
                </CollapsibleContent>
              </SidebarGroup>
            </Collapsible>
          );
        })}
      </SidebarContent>
      <SidebarRail />
    </Sidebar>
  );
}

/** One menu entry: icon + label link, active on its page and below, with its optional badge. */
function MenuLink({
  item,
  pathname,
  onNavigate,
}: {
  item: VisibleMenuItem;
  pathname: string;
  onNavigate: () => void;
}) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        asChild
        isActive={isMenuPathActive(pathname, item.path)}
        tooltip={item.label}
      >
        <Link to={item.path} onClick={onNavigate}>
          <item.icon />
          <span>{item.label}</span>
        </Link>
      </SidebarMenuButton>
      {item.useBadge && <MenuBadge useCount={item.useBadge} />}
    </SidebarMenuItem>
  );
}

/** A count next to a menu entry (e.g. low-stock items); nothing when 0 or unknown. */
function MenuBadge({ useCount }: { useCount: () => number | undefined }) {
  const count = useCount();
  if (count === undefined || count === 0) return null;
  return <SidebarMenuBadge aria-label={`${String(count)} to check`}>{count}</SidebarMenuBadge>;
}
