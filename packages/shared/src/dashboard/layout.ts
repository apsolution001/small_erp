/**
 * Dashboard layout API contract (one layout per user, saved on the server, scoped by company):
 *
 *   GET  /api/dashboard/layout         the user's layout (their preset's until they save one)
 *   PUT  /api/dashboard/layout         save it                          body: { items }
 *   POST /api/dashboard/layout/reset   replace it with a preset          body: { preset }
 *   GET  /api/dashboard/widgets/<id>   one widget's data (`widget-data.ts`)
 *
 * Every layout route is `authenticated` (the user's OWN layout); the server keeps only widgets the
 * user may see now, so a widget whose permission was taken away disappears by itself.
 */
import { z } from 'zod';
import { collides } from './layout-geometry.js';
import { dashboardPresetIdSchema } from './presets.js';
import {
  DASHBOARD_WIDGET_IDS,
  DASHBOARD_WIDGETS,
  dashboardWidgetIdSchema,
  type DashboardWidgetId,
} from './widget-catalogue.js';
import { DASHBOARD_GRID, DASHBOARD_MAX_WIDGET_HEIGHT } from './widget-definition.js';

export const DASHBOARD_ROUTES = {
  layout: '/dashboard/layout',
  resetLayout: '/dashboard/layout/reset',
  widget: (id: DashboardWidgetId) => `/dashboard/widgets/${id}`,
} as const;

const cellSchema = z.number().int();

/** One placed widget: its id and grid box, within the widget's size bounds and the grid. */
export const dashboardLayoutItemSchema = z
  .object({
    i: dashboardWidgetIdSchema,
    x: cellSchema.min(0).max(DASHBOARD_GRID.cols - 1),
    y: cellSchema.min(0).max(DASHBOARD_GRID.maxY),
    w: cellSchema.min(1).max(DASHBOARD_GRID.cols),
    h: cellSchema.min(1).max(DASHBOARD_MAX_WIDGET_HEIGHT),
  })
  .superRefine((item, ctx) => {
    const { size, title } = DASHBOARD_WIDGETS[item.i];
    if (item.x + item.w > DASHBOARD_GRID.cols) {
      ctx.addIssue({ code: 'custom', path: ['x'], message: `${title} goes past the grid edge.` });
    }
    if (item.w < size.minW || item.w > size.maxW) {
      ctx.addIssue({
        code: 'custom',
        path: ['w'],
        message: `${title} is ${String(size.minW)} to ${String(size.maxW)} columns wide.`,
      });
    }
    if (item.h < size.minH || item.h > size.maxH) {
      ctx.addIssue({
        code: 'custom',
        path: ['h'],
        message: `${title} is ${String(size.minH)} to ${String(size.maxH)} rows tall.`,
      });
    }
  });
export type DashboardLayoutItem = z.infer<typeof dashboardLayoutItemSchema>;

/** A whole layout: each widget at most once, no two widgets on the same cell. */
export const dashboardLayoutItemsSchema = z
  .array(dashboardLayoutItemSchema)
  .max(DASHBOARD_WIDGET_IDS.length)
  .superRefine((items, ctx) => {
    const seen = new Set<string>();
    items.forEach((item, index) => {
      if (seen.has(item.i)) {
        ctx.addIssue({ code: 'custom', path: [index, 'i'], message: 'Widget placed twice.' });
      }
      seen.add(item.i);
      if (items.slice(0, index).some((other) => collides(item, other))) {
        ctx.addIssue({ code: 'custom', path: [index], message: 'Widgets overlap.' });
      }
    });
  });

export const saveDashboardLayoutRequestSchema = z.object({ items: dashboardLayoutItemsSchema });
export type SaveDashboardLayoutRequest = z.input<typeof saveDashboardLayoutRequestSchema>;

export const resetDashboardLayoutRequestSchema = z.object({ preset: dashboardPresetIdSchema });
export type ResetDashboardLayoutRequest = z.input<typeof resetDashboardLayoutRequestSchema>;

/**
 * The user's layout: the preset it started from, the placed widgets (only ones the user may see,
 * packed) and whether it is saved (false = the default preset, nothing stored yet).
 */
export const dashboardLayoutResponseSchema = z.object({
  preset: dashboardPresetIdSchema,
  items: dashboardLayoutItemsSchema,
  saved: z.boolean(),
});
export type DashboardLayout = z.infer<typeof dashboardLayoutResponseSchema>;
