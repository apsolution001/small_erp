/**
 * The vocabulary of the dashboard (REMAINING-WORK item 7, owner direction 2026-12-14): what a
 * widget IS, the grid it sits on and the presets it can belong to. The widgets themselves are one
 * file each in `widgets/`, listed in `widget-catalogue.ts` (read the recipe there).
 *
 * - The grid has 12 columns. A widget's size is in grid cells: `w` columns by `h` rows.
 * - A widget has a kind: `card` (one figure + up to 5 small figures), `chart` (one bar series) or
 *   `list` (up to 20 rows). The kind fixes the shape of its data (`widget-data.ts`), so the API
 *   answer and the web renderer of every widget of a kind are the same.
 * - A widget belongs to ONE screen of the permission registry: the user sees it only with
 *   `<screen>.view` (Admin sees all).
 */
import type { ScreenKey } from '../core/permissions.js';

/** The dashboard grid: 12 columns; `maxY` bounds a saved row position (sanity limit). */
export const DASHBOARD_GRID = { cols: 12, maxY: 500 } as const;

export const DASHBOARD_WIDGET_KINDS = ['card', 'chart', 'list'] as const;
export type DashboardWidgetKind = (typeof DASHBOARD_WIDGET_KINDS)[number];

/** Starting layouts a user can pick (owner, 2026-12-14). Labels in `presets.ts`. */
export const DASHBOARD_PRESET_IDS = ['owner', 'sales', 'store', 'accounts', 'production'] as const;
export type DashboardPresetId = (typeof DASHBOARD_PRESET_IDS)[number];

/** A widget's size in grid cells: the default (`w`, `h`) and the bounds a user can resize to. */
export interface WidgetSize {
  readonly w: number;
  readonly h: number;
  readonly minW: number;
  readonly minH: number;
  readonly maxW: number;
  readonly maxH: number;
}

/** Default size per kind; a widget overrides only what it needs. */
export const DEFAULT_WIDGET_SIZES: Readonly<Record<DashboardWidgetKind, WidgetSize>> = {
  card: { w: 3, h: 4, minW: 2, minH: 3, maxW: 6, maxH: 6 },
  chart: { w: 6, h: 7, minW: 4, minH: 5, maxW: 12, maxH: 14 },
  list: { w: 6, h: 7, minW: 3, minH: 5, maxW: 12, maxH: 14 },
};

/** The tallest any widget may be (the layout schema's upper bound before the per-widget check). */
export const DASHBOARD_MAX_WIDGET_HEIGHT = 14;

export interface DashboardWidgetDefinition<
  Id extends string = string,
  Kind extends DashboardWidgetKind = DashboardWidgetKind,
> {
  /** kebab-case; also the file name and the API path `/api/dashboard/widgets/<id>`. */
  readonly id: Id;
  readonly title: string;
  /** One short line under the title (what is counted, which period). */
  readonly description: string;
  readonly kind: Kind;
  /** The screen whose `view` permission shows the widget (Admin sees every widget). */
  readonly screen: ScreenKey;
  readonly size: WidgetSize;
  /** The presets that place this widget. */
  readonly presets: readonly DashboardPresetId[];
}

export interface DashboardWidgetInput<Id extends string, Kind extends DashboardWidgetKind> {
  readonly id: Id;
  readonly title: string;
  readonly description: string;
  readonly kind: Kind;
  readonly screen: ScreenKey;
  /** Only what differs from the kind's default size. */
  readonly size?: Partial<WidgetSize>;
  readonly presets: readonly DashboardPresetId[];
}

/** Defines a widget with the kind's default size filled in (literal id and kind are kept). */
export function defineDashboardWidget<
  const Id extends string,
  const Kind extends DashboardWidgetKind,
>(input: DashboardWidgetInput<Id, Kind>): DashboardWidgetDefinition<Id, Kind> {
  return { ...input, size: { ...DEFAULT_WIDGET_SIZES[input.kind], ...input.size } };
}
