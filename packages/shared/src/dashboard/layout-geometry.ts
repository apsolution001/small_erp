/**
 * Pure layout maths of the dashboard grid, used by the API (normalize what is stored, build
 * presets) and the web app (add a widget). Same rules as react-grid-layout's vertical compactor,
 * so a layout the server stores is the layout the browser shows.
 *
 * A layout item is `{ i, x, y, w, h }` in grid cells: column `x` (0–11), row `y`, `w` columns wide,
 * `h` rows tall.
 */
import { DASHBOARD_GRID, type WidgetSize } from './widget-definition.js';

export interface GridBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface DashboardGridItem<Id extends string = string> extends GridBox {
  readonly i: Id;
}

/** True when two boxes share at least one cell. */
export function collides(a: GridBox, b: GridBox): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** The first row below every item (0 for an empty layout). */
export function layoutBottom(items: readonly GridBox[]): number {
  return items.reduce((bottom, item) => Math.max(bottom, item.y + item.h), 0);
}

const byRowThenColumn = (a: GridBox, b: GridBox) => a.y - b.y || a.x - b.x;

/**
 * Vertical compaction ("auto-pack"): items are taken top to bottom, left to right; each moves up
 * as far as it can without touching an item already packed, and an item that overlaps one is moved
 * down until it does not. Columns and sizes never change. Returns a new array in reading order.
 */
export function compactLayout<Id extends string>(
  items: readonly DashboardGridItem<Id>[],
): DashboardGridItem<Id>[] {
  const packed: DashboardGridItem<Id>[] = [];
  for (const item of [...items].sort(byRowThenColumn)) {
    let y = Math.max(0, item.y);
    const hits = (row: number) => packed.some((other) => collides({ ...item, y: row }, other));
    while (y > 0 && !hits(y - 1)) y -= 1;
    while (hits(y)) y += 1;
    packed.push({ ...item, y });
  }
  return packed;
}

/**
 * The first free spot for a `w`×`h` box, scanning rows top-down and columns left to right (used to
 * build a preset, so it fills every gap).
 */
export function firstFreeSpot(
  placed: readonly GridBox[],
  size: { readonly w: number; readonly h: number },
  cols: number = DASHBOARD_GRID.cols,
): { x: number; y: number } {
  const w = Math.min(size.w, cols);
  for (let y = 0; ; y += 1) {
    for (let x = 0; x + w <= cols; x += 1) {
      const box = { x, y, w, h: size.h };
      if (!placed.some((other) => collides(box, other))) return { x, y };
    }
  }
}

/** Places a new widget with its default size below everything, then packs the layout. */
export function appendToLayout<Id extends string>(
  items: readonly DashboardGridItem<Id>[],
  id: Id,
  size: WidgetSize,
): DashboardGridItem<Id>[] {
  return compactLayout([...items, { i: id, x: 0, y: layoutBottom(items), w: size.w, h: size.h }]);
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

/** Whole number within bounds; anything that is not a finite number becomes `fallback`. */
function cell(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? clamp(Math.round(value), min, max)
    : fallback;
}

/** A layout entry as stored or received, before it is trusted. */
export interface RawDashboardGridItem {
  readonly i: unknown;
  readonly x?: unknown;
  readonly y?: unknown;
  readonly w?: unknown;
  readonly h?: unknown;
}

/**
 * Makes any layout safe to show: keeps the first entry of each widget `sizeOf` knows (unknown,
 * hidden and repeated widgets are dropped), brings sizes into the widget's bounds and positions
 * onto the grid, then packs it (which also separates overlapping items).
 */
export function normalizeLayout<Id extends string>(
  raw: readonly RawDashboardGridItem[],
  sizeOf: (id: string) => WidgetSize | undefined,
  cols: number = DASHBOARD_GRID.cols,
): DashboardGridItem<Id>[] {
  const seen = new Set<string>();
  const items: DashboardGridItem<Id>[] = [];
  for (const entry of raw) {
    if (typeof entry.i !== 'string' || seen.has(entry.i)) continue;
    const size = sizeOf(entry.i);
    if (size === undefined) continue;
    seen.add(entry.i);
    const w = cell(entry.w, size.minW, Math.min(size.maxW, cols), size.w);
    const h = cell(entry.h, size.minH, size.maxH, size.h);
    items.push({
      i: entry.i as Id,
      x: cell(entry.x, 0, cols - w, 0),
      y: cell(entry.y, 0, DASHBOARD_GRID.maxY, DASHBOARD_GRID.maxY),
      w,
      h,
    });
  }
  return compactLayout(items);
}
