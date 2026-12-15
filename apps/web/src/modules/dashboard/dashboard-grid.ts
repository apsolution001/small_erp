/**
 * The dashboard grid's settings and the pure mapping between the saved layout and
 * react-grid-layout's items. Desktop: 12 columns, rows of 44 px, 16 px gaps (shadcn `gap-4`).
 * Narrower than `STACK_BELOW_PX`: one column in layout order, nothing to drag (owner: mobile is a
 * single column).
 */
import {
  DASHBOARD_GRID,
  DASHBOARD_WIDGETS,
  type DashboardGridItem,
  type DashboardWidgetId,
} from '@erp/shared';
import type { Layout, LayoutItem } from 'react-grid-layout';

export const ROW_HEIGHT_PX = 44;
export const GAP_PX = 16;
/** Below this container width the dashboard is one column (no dragging, no customizing). */
export const STACK_BELOW_PX = 768;

/** The card header: the only place a drag can start (so links and charts stay usable). */
export const DRAG_HANDLE_CLASS = 'dashboard-drag-handle';
/** Buttons inside the handle that must not start a drag. */
export const DRAG_CANCEL_CLASS = 'dashboard-no-drag';

export const GRID_CONFIG = {
  cols: DASHBOARD_GRID.cols,
  rowHeight: ROW_HEIGHT_PX,
  margin: [GAP_PX, GAP_PX] as [number, number],
  containerPadding: [0, 0] as [number, number],
};

export type DashboardItems = DashboardGridItem<DashboardWidgetId>[];

/** Saved items → grid items with each widget's size bounds. */
export function toGridLayout(items: readonly DashboardGridItem<DashboardWidgetId>[]): Layout {
  return items.map((item): LayoutItem => {
    const { minW, maxW, minH, maxH } = DASHBOARD_WIDGETS[item.i].size;
    return { i: item.i, x: item.x, y: item.y, w: item.w, h: item.h, minW, maxW, minH, maxH };
  });
}

/** Grid items → saved items (only known widgets, only the box). */
export function fromGridLayout(layout: Layout): DashboardItems {
  return layout
    .filter((item): item is LayoutItem & { i: DashboardWidgetId } => item.i in DASHBOARD_WIDGETS)
    .map((item) => ({ i: item.i, x: item.x, y: item.y, w: item.w, h: item.h }));
}

/** Same widgets at the same boxes (order ignored). */
export function sameItems(
  a: readonly DashboardGridItem[],
  b: readonly DashboardGridItem[],
): boolean {
  if (a.length !== b.length) return false;
  const key = (item: DashboardGridItem) =>
    `${item.i}:${String(item.x)}:${String(item.y)}:${String(item.w)}:${String(item.h)}`;
  const keys = new Set(a.map(key));
  return b.every((item) => keys.has(key(item)));
}

/** Pixel height of an `h`-row widget (the stacked mobile view uses the same heights). */
export function widgetHeightPx(h: number): number {
  return h * ROW_HEIGHT_PX + (h - 1) * GAP_PX;
}

/** Reading order: top to bottom, left to right (the stacked mobile order). */
export function readingOrder<T extends DashboardGridItem>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => a.y - b.y || a.x - b.x);
}
