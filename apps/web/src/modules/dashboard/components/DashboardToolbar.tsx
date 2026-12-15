import type { DashboardPresetId, DashboardWidgetId } from '@erp/shared';
import { Check, LayoutGrid } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { AddWidgetPanel } from './AddWidgetPanel';
import { ResetLayoutMenu } from './ResetLayoutMenu';

/**
 * Above the widgets: "Customize" switches to editing (so normal use never drags a card by
 * accident); while editing, Add widget, Reset to preset and Done.
 */
export function DashboardToolbar({
  editing,
  allowed,
  available,
  onEditingChange,
  onAdd,
  onReset,
}: {
  editing: boolean;
  allowed: readonly DashboardWidgetId[];
  available: readonly DashboardWidgetId[];
  onEditingChange: (editing: boolean) => void;
  onAdd: (id: DashboardWidgetId) => void;
  onReset: (preset: DashboardPresetId) => Promise<unknown>;
}) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {editing ? (
        <>
          <AddWidgetPanel available={available} onAdd={onAdd} />
          <ResetLayoutMenu allowed={allowed} onReset={onReset} />
          <Button
            onClick={() => {
              onEditingChange(false);
            }}
          >
            <Check data-icon="inline-start" />
            Done
          </Button>
        </>
      ) : (
        <Button
          variant="outline"
          onClick={() => {
            onEditingChange(true);
          }}
        >
          <LayoutGrid data-icon="inline-start" />
          Customize
        </Button>
      )}
    </div>
  );
}
