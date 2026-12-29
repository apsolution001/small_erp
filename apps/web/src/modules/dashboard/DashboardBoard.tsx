import {
  allowedWidgets,
  appendToLayout,
  compactLayout,
  DASHBOARD_WIDGETS,
  type DashboardLayout,
  type DashboardPresetId,
  type DashboardWidgetId,
} from '@erp/shared';
import { CircleAlert } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useContainerWidth, type Layout } from 'react-grid-layout';
import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useAuthenticatedSession } from '@/core/auth/session-context';
import { hasPermission } from '@/core/permissions/permissions';
import { DashboardGrid } from './components/DashboardGrid';
import { DashboardSkeleton } from './components/DashboardSkeleton';
import { DashboardToolbar } from './components/DashboardToolbar';
import { GettingStartedCard } from './components/GettingStartedCard';
import { useDashboardLayout, useResetDashboardLayout } from './dashboard.api';
import { fromGridLayout, sameItems, STACK_BELOW_PX, type DashboardItems } from './dashboard-grid';
import { useLayoutSaver } from './use-layout-saver';

function EmptyDashboard({ canAdd }: { canAdd: boolean }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>No widgets on your dashboard</CardTitle>
        <CardDescription>
          {canAdd
            ? 'Choose Customize, then Add widget, or reset to a preset.'
            : 'Your role has no dashboard widgets yet. Your admin can give you access to the reports you need.'}
        </CardDescription>
      </CardHeader>
    </Card>
  );
}

/** The user's layout, editable: every change is shown at once and saved after a short pause. */
function DashboardEditor({
  initial,
  allowed,
}: {
  initial: DashboardLayout;
  allowed: readonly DashboardWidgetId[];
}) {
  const [items, setItems] = useState<DashboardItems>(initial.items);
  const [editingWanted, setEditingWanted] = useState(false);
  const saver = useLayoutSaver();
  const reset = useResetDashboardLayout();
  const { width, containerRef, mounted } = useContainerWidth({ measureBeforeMount: true });
  const stacked = width < STACK_BELOW_PX;
  const editing = editingWanted && !stacked;

  // A widget whose permission was taken away during the session is hidden at once.
  const visible = useMemo(() => {
    const permitted = new Set(allowed);
    return items.filter((item) => permitted.has(item.i));
  }, [items, allowed]);
  const available = allowed.filter((id) => !visible.some((item) => item.i === id));

  const commit = (next: DashboardItems) => {
    setItems(next);
    saver.schedule(next);
  };

  const onLayoutChange = (layout: Layout) => {
    // Only the user's own drags and resizes count, never the grid settling on first paint.
    if (!editing) return;
    const next = fromGridLayout(layout);
    if (!sameItems(next, visible)) commit(next);
  };

  const add = (id: DashboardWidgetId) => {
    commit(appendToLayout(visible, id, DASHBOARD_WIDGETS[id].size));
  };

  const remove = (id: DashboardWidgetId) => {
    commit(compactLayout(visible.filter((item) => item.i !== id)));
  };

  const resetTo = async (preset: DashboardPresetId) => {
    // A save still waiting or running must not land after the reset.
    await saver.settle();
    const layout = await reset.mutateAsync(preset);
    setItems(layout.items);
  };

  const setEditing = (on: boolean) => {
    setEditingWanted(on);
    if (!on) saver.flush();
  };

  return (
    <div className="flex flex-col gap-4">
      {!stacked && allowed.length > 0 && (
        <DashboardToolbar
          editing={editing}
          allowed={allowed}
          available={available}
          onEditingChange={setEditing}
          onAdd={add}
          onReset={resetTo}
        />
      )}
      {saver.failed && (
        <Alert variant="destructive">
          <CircleAlert />
          <AlertTitle>Your dashboard layout could not be saved.</AlertTitle>
          <AlertDescription>Your changes are still on screen. Try saving again.</AlertDescription>
          <AlertAction>
            <Button variant="outline" size="sm" onClick={saver.retry}>
              Try again
            </Button>
          </AlertAction>
        </Alert>
      )}
      <div ref={containerRef}>
        {visible.length === 0 ? (
          <EmptyDashboard canAdd={allowed.length > 0} />
        ) : (
          mounted && (
            <DashboardGrid
              items={visible}
              width={width}
              stacked={stacked}
              editing={editing}
              onLayoutChange={onLayoutChange}
              onRemove={remove}
            />
          )
        )}
      </div>
    </div>
  );
}

/** The widgets, once the user's saved layout is here. */
function DashboardLayoutArea() {
  const session = useAuthenticatedSession();
  const allowed = useMemo(
    () => allowedWidgets((permission) => hasPermission(session, permission)),
    [session],
  );
  const layout = useDashboardLayout();

  if (layout.isPending) return <DashboardSkeleton />;
  if (layout.isError) {
    return (
      <Alert variant="destructive">
        <CircleAlert />
        <AlertTitle>Your dashboard could not be loaded.</AlertTitle>
        <AlertAction>
          <Button variant="outline" size="sm" onClick={() => void layout.refetch()}>
            Try again
          </Button>
        </AlertAction>
      </Alert>
    );
  }
  return <DashboardEditor initial={layout.data} allowed={allowed} />;
}

/**
 * The dashboard (home page body, lazy-loaded): "Getting started" for a new organization, then the
 * predefined widgets the user arranges, each shown only with its module permission (Admin sees
 * all). Layout per user, saved on the server.
 */
export function DashboardBoard() {
  return (
    <div className="flex flex-col gap-4">
      <GettingStartedCard />
      <DashboardLayoutArea />
    </div>
  );
}
