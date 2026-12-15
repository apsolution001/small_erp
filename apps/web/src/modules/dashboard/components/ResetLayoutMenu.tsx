import {
  DASHBOARD_PRESET_IDS,
  DASHBOARD_PRESETS,
  presetWidgets,
  type DashboardPresetId,
  type DashboardWidgetId,
} from '@erp/shared';
import { RotateCcw } from 'lucide-react';
import { useState } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';

function widgetCount(count: number): string {
  return count === 1 ? '1 widget' : `${String(count)} widgets`;
}

/**
 * "Reset to preset": pick a preset (with how many widgets it places for this user), confirm, and
 * the layout is replaced by it. Presets with nothing the user may see are disabled.
 */
export function ResetLayoutMenu({
  allowed,
  onReset,
}: {
  allowed: readonly DashboardWidgetId[];
  /** Replaces the layout; rejects with the API error. */
  onReset: (preset: DashboardPresetId) => Promise<unknown>;
}) {
  const [chosen, setChosen] = useState<DashboardPresetId | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    if (chosen === null) return;
    setPending(true);
    setError(null);
    try {
      await onReset(chosen);
      setChosen(null);
    } catch (caught) {
      setError(serverFormErrors(caught, { fields: [] }).form);
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline">
            <RotateCcw data-icon="inline-start" />
            Reset to preset
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuLabel>Start again from</DropdownMenuLabel>
          {DASHBOARD_PRESET_IDS.map((preset) => {
            const count = presetWidgets(preset, allowed).length;
            return (
              <DropdownMenuItem
                key={preset}
                disabled={count === 0}
                onSelect={() => {
                  setError(null);
                  setChosen(preset);
                }}
              >
                <div className="flex flex-col">
                  <span>{DASHBOARD_PRESETS[preset].label}</span>
                  <span className="text-muted-foreground">{widgetCount(count)}</span>
                </div>
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog
        open={chosen !== null}
        onOpenChange={(open) => {
          if (!open && !pending) setChosen(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Reset to {chosen === null ? 'a preset' : DASHBOARD_PRESETS[chosen].label}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Your dashboard is replaced by this preset. Widgets you added, moved or resized are not
              kept.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <FormAlert message={error} />
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={pending}
              onClick={(event) => {
                event.preventDefault();
                void confirm();
              }}
            >
              {pending ? 'Resetting…' : 'Reset'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
