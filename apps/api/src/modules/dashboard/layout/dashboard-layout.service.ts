/**
 * The signed-in user's own dashboard layout (contract `dashboard/layout.ts`).
 *
 * - The widgets a user may see come from their permissions NOW (`allowedWidgets`, Admin sees all).
 *   Every answer and every stored layout holds only those: a widget whose permission was taken
 *   away is dropped on the next read, and one sent without permission is dropped on save.
 * - Every layout is normalized (`normalizeLayout`: known widgets, sizes within bounds, packed with
 *   no gaps), so what is stored is exactly what the browser shows.
 * - No saved row: the user's default preset (`defaultPreset`), nothing written (GET has no side
 *   effect). Saving or resetting writes the row.
 * - Not audited: a layout is a personal display preference, not business data, and the browser
 *   saves it after every drag.
 */
import {
  allowedWidgets,
  DASHBOARD_WIDGETS,
  dashboardPresetIdSchema,
  defaultPreset,
  normalizeLayout,
  presetLayout,
  type DashboardGridItem,
  type DashboardLayout,
  type DashboardPresetId,
  type DashboardWidgetId,
  type RawDashboardGridItem,
} from '@erp/shared';
import { hasPermission, type AccessSubject } from '../../../core/auth/auth-context.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import { findLayout, upsertLayout } from './dashboard-layout.repo.js';

/** The widgets this user may see, in catalogue order. */
export function visibleWidgets(subject: AccessSubject): DashboardWidgetId[] {
  return allowedWidgets((permission) => hasPermission(subject, permission));
}

const isEntry = (value: unknown): value is RawDashboardGridItem =>
  typeof value === 'object' && value !== null;

/** Any stored or received layout → only visible widgets, within bounds, packed. */
function cleanLayout(
  raw: unknown,
  allowed: readonly DashboardWidgetId[],
): DashboardGridItem<DashboardWidgetId>[] {
  const visible: ReadonlySet<string> = new Set(allowed);
  const entries = Array.isArray(raw) ? raw.filter(isEntry) : [];
  return normalizeLayout<DashboardWidgetId>(entries, (id) =>
    visible.has(id) ? DASHBOARD_WIDGETS[id as DashboardWidgetId].size : undefined,
  );
}

/** A stored preset outside today's list (never expected: CHECK constraint) reads as the default. */
function presetOf(stored: string, allowed: readonly DashboardWidgetId[]): DashboardPresetId {
  const parsed = dashboardPresetIdSchema.safeParse(stored);
  return parsed.success ? parsed.data : defaultPreset(allowed);
}

export function getDashboardLayout(
  ctx: ServiceContext,
  subject: AccessSubject,
): Promise<DashboardLayout> {
  const allowed = visibleWidgets(subject);
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const stored = await findLayout(t, ctx.scope.userId);
    if (stored === null) {
      const preset = defaultPreset(allowed);
      return { preset, items: presetLayout(preset, allowed), saved: false };
    }
    return {
      preset: presetOf(stored.preset, allowed),
      items: cleanLayout(stored.layout, allowed),
      saved: true,
    };
  });
}

/** Saves the user's arrangement (already checked by `saveDashboardLayoutRequestSchema`). */
export function saveDashboardLayout(
  ctx: ServiceContext,
  subject: AccessSubject,
  body: { items: readonly RawDashboardGridItem[] },
): Promise<DashboardLayout> {
  const allowed = visibleWidgets(subject);
  const items = cleanLayout(body.items, allowed);
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const row = await upsertLayout(t, ctx.scope.userId, {
      preset: defaultPreset(allowed),
      layout: items,
      replacePreset: false,
    });
    return { preset: presetOf(row.preset, allowed), items, saved: true };
  });
}

/** Replaces the user's layout with `preset` (only the widgets they may see). */
export function resetDashboardLayout(
  ctx: ServiceContext,
  subject: AccessSubject,
  preset: DashboardPresetId,
): Promise<DashboardLayout> {
  const allowed = visibleWidgets(subject);
  const items = presetLayout(preset, allowed);
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    await upsertLayout(t, ctx.scope.userId, { preset, layout: items, replacePreset: true });
    return { preset, items, saved: true };
  });
}
