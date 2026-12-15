/**
 * What a dashboard widget's web side is: a small view config. The kind's renderer
 * (`components/CardWidgetBody`, `ChartWidgetBody`, `ListWidgetBody`) draws the data; the frame
 * (title, description, link, loading / error states, remove button) is the same for every widget.
 */
import { DASHBOARD_WIDGETS, type DashboardWidgetDataOf, type DashboardWidgetId } from '@erp/shared';
import type { ComponentType } from 'react';
import { MENU_ENTRIES } from '@/core/layout/menu';

export interface WidgetView<Id extends DashboardWidgetId = DashboardWidgetId> {
  readonly id: Id;
  /**
   * The page the header links to. Default: the menu page of the widget's screen. `null` = no link.
   */
  readonly href?: string | null;
  /** List widgets: the page of one row (from the row's `id`). Without it rows are plain text. */
  readonly rowHref?: (rowId: string) => string;
  /** Replaces the kind's renderer (only when the standard one cannot show the data). */
  readonly Body?: ComponentType<{ data: DashboardWidgetDataOf<Id> }>;
}

/** Defines a widget's view (keeps the literal id, so `Body` gets the widget's own data type). */
export function defineWidgetView<const Id extends DashboardWidgetId>(
  view: WidgetView<Id>,
): WidgetView<Id> {
  return view;
}

/** One view per catalogue widget (a missing one is a compile error). */
export type WidgetViews = { readonly [Id in DashboardWidgetId]: WidgetView<Id> };

/** The header link of a widget: its own `href`, else its screen's menu page (if built). */
export function widgetHref(view: WidgetView): string | null {
  if (view.href !== undefined) return view.href;
  const { screen } = DASHBOARD_WIDGETS[view.id];
  return MENU_ENTRIES.find((entry) => entry.screen === screen && entry.built)?.path ?? null;
}
