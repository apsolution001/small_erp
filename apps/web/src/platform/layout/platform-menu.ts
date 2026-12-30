/**
 * The master admin sidebar menu. Every platform user sees every entry (the platform has no roles
 * yet; the API checks the platform session on every route).
 */
import {
  CalendarClock,
  Building2,
  History,
  IndianRupee,
  LayoutDashboard,
  LogIn,
  Mail,
  Megaphone,
  ReceiptText,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { PLATFORM_HOME, PLATFORM_PATHS } from '../platform-paths';

export interface PlatformMenuItem {
  readonly id: string;
  readonly label: string;
  readonly path: string;
  readonly icon: LucideIcon;
}

export const PLATFORM_MENU: readonly PlatformMenuItem[] = [
  { id: 'dashboard', label: 'Dashboard', path: PLATFORM_PATHS.home, icon: LayoutDashboard },
  {
    id: 'organizations',
    label: 'Organizations',
    path: PLATFORM_PATHS.organizations,
    icon: Building2,
  },
  { id: 'payments', label: 'Payments', path: PLATFORM_PATHS.payments, icon: IndianRupee },
  { id: 'due', label: 'Due', path: PLATFORM_PATHS.due, icon: CalendarClock },
  { id: 'login-audit', label: 'Login audit', path: PLATFORM_PATHS.loginAudit, icon: LogIn },
  {
    id: 'announcements',
    label: 'Announcements',
    path: PLATFORM_PATHS.announcements,
    icon: Megaphone,
  },
  { id: 'team', label: 'Team', path: PLATFORM_PATHS.team, icon: Users },
  { id: 'activity', label: 'Team activity', path: PLATFORM_PATHS.activity, icon: History },
  { id: 'email-settings', label: 'Email settings', path: PLATFORM_PATHS.emailSettings, icon: Mail },
  {
    id: 'billing-settings',
    label: 'Billing settings',
    path: PLATFORM_PATHS.billingSettings,
    icon: ReceiptText,
  },
];

/**
 * True when `pathname` is the entry's page or below it. The dashboard (`/platform`) matches only
 * itself, otherwise it would be active on every platform page.
 */
export function isPlatformMenuActive(pathname: string, path: string): boolean {
  const current = pathname.replace(/\/+$/, '') || '/';
  if (path === PLATFORM_HOME) return current === PLATFORM_HOME;
  return current === path || current.startsWith(`${path}/`);
}
