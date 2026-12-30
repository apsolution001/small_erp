/**
 * The sidebar menu: ONE config for every screen. Adding a screen is one line in `MENU_ENTRIES`
 * (its SCREENS key, path and icon); set `built: true` in the same commit that adds its routes.
 *
 * Owner rule: the menu shows only screens that are built AND that the user can view
 * (`<screen>.view`; Admin has all). A group with no visible entry is hidden. Groups follow the ERP
 * order: Masters → CRM → Sales → Purchase → Inventory → Accounts → Production → Projects →
 * Settings. An entry's group and label come from the shared SCREENS registry, so they are never
 * written twice.
 *
 * A screen may have a second page in the menu (Settings → Subscription belongs to the company
 * settings screen `masters.company` and shares its view permission, owner decision 2026-12-15):
 * that entry repeats the screen and sets its own `label`. An entry is identified by its `path`
 * (unique), never by its screen.
 */
import { SCREENS, type ScreenKey } from '@erp/shared';
import { HOME_PATH } from '../auth/auth-redirects';
import {
  ArrowLeftRight,
  Banknote,
  BookOpenText,
  Boxes,
  Building2,
  CalendarClock,
  ClipboardList,
  Clock,
  Contact,
  CreditCard,
  Factory,
  HandCoins,
  FileText,
  FolderKanban,
  Grid3x3,
  Hourglass,
  LayoutDashboard,
  NotebookText,
  Package,
  PackageCheck,
  PackageMinus,
  PackagePlus,
  Percent,
  Receipt,
  ReceiptText,
  RotateCcw,
  Ruler,
  ShieldCheck,
  ShoppingCart,
  SlidersHorizontal,
  Target,
  TriangleAlert,
  Truck,
  Undo2,
  UserRound,
  Users,
  Warehouse,
  type LucideIcon,
} from 'lucide-react';
import { useLowStockCount } from '@/modules/inventory/low-stock/use-low-stock-count';
import { canViewScreen, type PermissionSubject } from '../permissions/permissions';

export type MenuGroupId =
  | 'masters'
  | 'crm'
  | 'sales'
  | 'purchase'
  | 'inventory'
  | 'accounts'
  | 'production'
  | 'projects'
  | 'settings';

export interface MenuGroup {
  readonly id: MenuGroupId;
  readonly label: string;
}

/** Menu groups in ERP order. */
export const MENU_GROUPS: readonly MenuGroup[] = [
  { id: 'masters', label: 'Masters' },
  { id: 'crm', label: 'CRM' },
  { id: 'sales', label: 'Sales' },
  { id: 'purchase', label: 'Purchase' },
  { id: 'inventory', label: 'Inventory' },
  { id: 'accounts', label: 'Accounts' },
  { id: 'production', label: 'Production' },
  { id: 'projects', label: 'Projects' },
  { id: 'settings', label: 'Settings' },
];

export interface MenuEntry {
  /** Decides the group and the view permission (`<screen>.view`). */
  readonly screen: ScreenKey;
  /** Unique among the entries: the entry's identity (React key, active link). */
  readonly path: string;
  /** Only for a second page of a screen; otherwise the label is the screen's, from SCREENS. */
  readonly label?: string;
  readonly icon: LucideIcon;
  /** False until the screen's routes exist, or while the owner keeps it out of the menu. */
  readonly built: boolean;
  /** Optional count shown on the menu entry (a hook; undefined or 0 = no badge). */
  readonly useBadge?: () => number | undefined;
}

/** Every screen of the menu, in display order within its group. */
export const MENU_ENTRIES: readonly MenuEntry[] = [
  { screen: 'masters.customer', path: '/masters/customers', icon: UserRound, built: true },
  { screen: 'masters.supplier', path: '/masters/suppliers', icon: Truck, built: true },
  { screen: 'crm.contact', path: '/masters/contact-persons', icon: Contact, built: true },
  { screen: 'masters.item', path: '/masters/items', icon: Package, built: true },
  { screen: 'masters.uom', path: '/masters/uoms', icon: Ruler, built: true },
  { screen: 'masters.warehouse', path: '/masters/warehouses', icon: Warehouse, built: true },
  {
    screen: 'masters.paymentTerm',
    path: '/masters/payment-terms',
    icon: CalendarClock,
    built: true,
  },
  { screen: 'masters.shift', path: '/masters/shifts', icon: Clock, built: true },
  { screen: 'crm.lead', path: '/crm/leads', icon: Target, built: true },
  { screen: 'crm.followUp', path: '/crm/activities', icon: CalendarClock, built: true },
  { screen: 'sales.quotation', path: '/sales/quotations', icon: FileText, built: true },
  { screen: 'sales.order', path: '/sales/orders', icon: ClipboardList, built: true },
  {
    screen: 'sales.deliveryChallan',
    path: '/sales/delivery-challans',
    icon: PackageMinus,
    built: true,
  },
  { screen: 'sales.invoice', path: '/sales/invoices', icon: Receipt, built: true },
  { screen: 'sales.return', path: '/sales/returns', icon: RotateCcw, built: true },
  { screen: 'purchase.order', path: '/purchase/orders', icon: ShoppingCart, built: true },
  { screen: 'purchase.receipt', path: '/purchase/receipts', icon: PackageCheck, built: true },
  { screen: 'purchase.bill', path: '/purchase/bills', icon: ReceiptText, built: true },
  { screen: 'purchase.return', path: '/purchase/returns', icon: Undo2, built: true },
  { screen: 'inventory.bin', path: '/inventory/bins', icon: Grid3x3, built: true },
  {
    screen: 'inventory.openingStock',
    path: '/inventory/opening-stock',
    icon: PackagePlus,
    built: true,
  },
  {
    screen: 'inventory.adjustment',
    path: '/inventory/adjustments',
    icon: SlidersHorizontal,
    built: true,
  },
  {
    screen: 'inventory.stockTransfer',
    path: '/inventory/stock-transfers',
    icon: ArrowLeftRight,
    built: true,
  },
  {
    screen: 'inventory.stockLedger',
    path: '/inventory/stock-ledger',
    icon: BookOpenText,
    built: true,
  },
  { screen: 'inventory.stockOnHand', path: '/inventory/stock-on-hand', icon: Boxes, built: true },
  {
    screen: 'inventory.lowStock',
    path: '/inventory/low-stock',
    icon: TriangleAlert,
    built: true,
    useBadge: useLowStockCount,
  },
  { screen: 'accounts.receipt', path: '/accounts/receipts', icon: HandCoins, built: true },
  { screen: 'accounts.payment', path: '/accounts/payments', icon: Banknote, built: true },
  { screen: 'accounts.ledger', path: '/accounts/ledger', icon: NotebookText, built: true },
  { screen: 'accounts.outstanding', path: '/accounts/outstanding', icon: Hourglass, built: true },
  { screen: 'accounts.gstTds', path: '/accounts/gst-tds', icon: Percent, built: true },
  {
    screen: 'production.dailyProduction',
    path: '/production/daily-production',
    icon: Factory,
    built: true,
  },
  // Not in the menu (owner, 2026-12-23): not needed now. The screen itself still exists.
  { screen: 'projects.project', path: '/projects', icon: FolderKanban, built: false },
  { screen: 'masters.company', path: '/settings/company', icon: Building2, built: true },
  {
    screen: 'masters.company',
    path: '/settings/subscription',
    label: 'Subscription',
    icon: CreditCard,
    built: true,
  },
  { screen: 'settings.users', path: '/settings/users', icon: Users, built: true },
  { screen: 'settings.roles', path: '/settings/roles', icon: ShieldCheck, built: true },
];

/** The home page sits above the groups and is shown to every logged-in user. */
export const HOME_MENU_ITEM = {
  label: 'Dashboard',
  path: HOME_PATH,
  icon: LayoutDashboard,
} as const;

export interface VisibleMenuItem {
  readonly screen: ScreenKey;
  readonly label: string;
  /** Unique: the item's identity (React key). */
  readonly path: string;
  readonly icon: LucideIcon;
  readonly useBadge?: () => number | undefined;
}

export interface VisibleMenuGroup extends MenuGroup {
  readonly items: readonly VisibleMenuItem[];
}

/** The menu group of a screen (from SCREENS; compile error if a group is missing here). */
export function screenMenuGroup(screen: ScreenKey): MenuGroupId {
  return SCREENS[screen].group;
}

/** The groups and entries this user sees: built + viewable entries, groups without one dropped. */
export function visibleMenu(
  session: PermissionSubject | null | undefined,
  entries: readonly MenuEntry[] = MENU_ENTRIES,
  groups: readonly MenuGroup[] = MENU_GROUPS,
): VisibleMenuGroup[] {
  const shown = entries.filter((entry) => entry.built && canViewScreen(session, entry.screen));
  return groups
    .map((group) => ({
      ...group,
      items: shown
        .filter((entry) => screenMenuGroup(entry.screen) === group.id)
        .map((entry) => ({
          screen: entry.screen,
          label: entry.label ?? SCREENS[entry.screen].label,
          path: entry.path,
          icon: entry.icon,
          ...(entry.useBadge ? { useBadge: entry.useBadge } : {}),
        })),
    }))
    .filter((group) => group.items.length > 0);
}

/** The group holding the page now open (it starts expanded); null on pages outside the groups. */
export function activeMenuGroup(
  groups: readonly VisibleMenuGroup[],
  pathname: string,
): MenuGroupId | null {
  const group = groups.find((g) => g.items.some((item) => isMenuPathActive(pathname, item.path)));
  return group?.id ?? null;
}

/** A menu link is active on its own page and every page below it (`/masters/uoms/123/edit`). */
export function isMenuPathActive(pathname: string, path: string): boolean {
  return pathname === path || pathname.startsWith(`${path}/`);
}
