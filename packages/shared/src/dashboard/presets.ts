/**
 * Dashboard presets (owner, 2026-12-14): starting layouts the user can change. A preset places
 * only the widgets the user may see; which widgets a preset holds is written on each widget
 * (`presets: [...]` in `widgets/<id>.ts`), so adding a widget never touches this file.
 *
 * Placement: cards first, then charts, then lists (catalogue order within a kind), each in the
 * first free spot top-down, left to right, at its default size. The result is stable under
 * packing: compacting it moves nothing (widgets of different heights can still leave holes).
 */
import { z } from 'zod';
import { firstFreeSpot, type DashboardGridItem } from './layout-geometry.js';
import {
  DASHBOARD_WIDGET_IDS,
  DASHBOARD_WIDGETS,
  type DashboardWidgetId,
} from './widget-catalogue.js';
import {
  DASHBOARD_PRESET_IDS,
  DASHBOARD_WIDGET_KINDS,
  type DashboardPresetId,
} from './widget-definition.js';

export const DASHBOARD_PRESETS: Readonly<Record<DashboardPresetId, { label: string }>> = {
  owner: { label: 'Owner / Admin' },
  sales: { label: 'Sales' },
  store: { label: 'Store / Inventory' },
  accounts: { label: 'Accounts' },
  production: { label: 'Production' },
};

export const dashboardPresetIdSchema = z.enum(DASHBOARD_PRESET_IDS);

/** The widgets a preset places for this user, in placement order. */
export function presetWidgets(
  preset: DashboardPresetId,
  allowed: readonly DashboardWidgetId[],
): DashboardWidgetId[] {
  const visible = new Set(allowed);
  const kindOrder = (id: DashboardWidgetId) =>
    DASHBOARD_WIDGET_KINDS.indexOf(DASHBOARD_WIDGETS[id].kind);
  return DASHBOARD_WIDGET_IDS.filter(
    (id) =>
      visible.has(id) && (DASHBOARD_WIDGETS[id].presets as readonly string[]).includes(preset),
  ).sort((a, b) => kindOrder(a) - kindOrder(b)); // stable: catalogue order within a kind
}

/** The preset's layout for a user who may see `allowed`. */
export function presetLayout(
  preset: DashboardPresetId,
  allowed: readonly DashboardWidgetId[],
): DashboardGridItem<DashboardWidgetId>[] {
  const placed: DashboardGridItem<DashboardWidgetId>[] = [];
  for (const id of presetWidgets(preset, allowed)) {
    const { w, h } = DASHBOARD_WIDGETS[id].size;
    placed.push({ i: id, ...firstFreeSpot(placed, { w, h }), w, h });
  }
  return placed;
}

/**
 * The preset a user starts with before saving a layout: the one that shows them the most widgets
 * (ties: the first in `DASHBOARD_PRESET_IDS`, so Owner / Admin for anyone who sees everything).
 */
export function defaultPreset(allowed: readonly DashboardWidgetId[]): DashboardPresetId {
  let best: DashboardPresetId = DASHBOARD_PRESET_IDS[0];
  let bestCount = -1;
  for (const preset of DASHBOARD_PRESET_IDS) {
    const count = presetWidgets(preset, allowed).length;
    if (count > bestCount) {
      best = preset;
      bestCount = count;
    }
  }
  return best;
}
