/**
 * Dashboard API hooks (contract `@erp/shared` dashboard/layout.ts and widget-data.ts).
 *
 *   GET  /dashboard/layout          → useDashboardLayout
 *   PUT  /dashboard/layout          → saveDashboardLayout (debounced by use-layout-saver.ts)
 *   POST /dashboard/layout/reset    → useResetDashboardLayout
 *   GET  /dashboard/widgets/<id>    → useWidgetData(id)
 *
 * Keys live under `['dashboard']`; the session sync clears the whole cache when the user changes,
 * so one user's layout or figures never show for another.
 */
import {
  DASHBOARD_ROUTES,
  DASHBOARD_WIDGETS,
  dashboardLayoutResponseSchema,
  WIDGET_DATA_SCHEMAS,
  type DashboardGridItem,
  type DashboardLayout,
  type DashboardPresetId,
  type DashboardWidgetId,
  type WidgetDataByKind,
} from '@erp/shared';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api } from '@/core/api/client';
import { DASHBOARD_WIDGETS_KEY } from '@/core/api/shared-query-keys';

export const dashboardKeys = {
  all: ['dashboard'] as const,
  layout: ['dashboard', 'layout'] as const,
  widget: (id: DashboardWidgetId) => [...DASHBOARD_WIDGETS_KEY, id] as const,
};

export function useDashboardLayout() {
  return useQuery({
    queryKey: dashboardKeys.layout,
    queryFn: ({ signal }) =>
      api.get(DASHBOARD_ROUTES.layout, dashboardLayoutResponseSchema, { signal }),
  });
}

/** Saves the layout and keeps the cached copy in step (works after the page has unmounted). */
export async function saveDashboardLayout(
  queryClient: QueryClient,
  items: readonly DashboardGridItem<DashboardWidgetId>[],
): Promise<DashboardLayout> {
  const saved = await api.put(DASHBOARD_ROUTES.layout, dashboardLayoutResponseSchema, { items });
  queryClient.setQueryData(dashboardKeys.layout, saved);
  return saved;
}

export function useResetDashboardLayout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (preset: DashboardPresetId) =>
      api.post(DASHBOARD_ROUTES.resetLayout, dashboardLayoutResponseSchema, { preset }),
    onSuccess: (layout) => {
      queryClient.setQueryData(dashboardKeys.layout, layout);
    },
  });
}

/** A widget's answer together with its kind, so the renderer can switch on `kind`. */
export type WidgetAnswer = {
  [K in keyof WidgetDataByKind]: { kind: K; data: WidgetDataByKind[K] };
}[keyof WidgetDataByKind];

/** How often a visible widget refreshes its figures on its own. */
const WIDGET_REFRESH_MS = 5 * 60_000;

export function useWidgetData(id: DashboardWidgetId) {
  const { kind } = DASHBOARD_WIDGETS[id];
  return useQuery({
    queryKey: dashboardKeys.widget(id),
    queryFn: async ({ signal }): Promise<WidgetAnswer> => {
      const data = await api.get(DASHBOARD_ROUTES.widget(id), WIDGET_DATA_SCHEMAS[kind], {
        signal,
      });
      // The schema was picked by `kind`, so `data` is that kind's shape (TS loses the link).
      return { kind, data } as WidgetAnswer;
    },
    refetchInterval: WIDGET_REFRESH_MS,
  });
}
