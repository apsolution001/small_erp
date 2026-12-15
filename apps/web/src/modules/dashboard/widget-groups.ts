import { DASHBOARD_WIDGETS, SCREENS, type DashboardWidgetId } from '@erp/shared';
import { MENU_GROUPS, type MenuGroup } from '@/core/layout/menu';

/** One module heading of the "Add widget" panel with its widgets. */
export interface WidgetGroup extends MenuGroup {
  readonly widgets: readonly DashboardWidgetId[];
}

/**
 * Widgets grouped by the menu group of their screen (Sales, Purchase, Inventory …), in the
 * sidebar's ERP order; widgets keep their catalogue order inside a group, empty groups are left out.
 */
export function groupWidgetsByModule(ids: readonly DashboardWidgetId[]): WidgetGroup[] {
  return MENU_GROUPS.map((group) => ({
    ...group,
    widgets: ids.filter((id) => SCREENS[DASHBOARD_WIDGETS[id].screen].group === group.id),
  })).filter((group) => group.widgets.length > 0);
}
