import type { LeadStage } from '@erp/shared';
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
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { leadStageApi } from '@/modules/crm/lead-stage/lead-stage.api';

/** "3 leads are in this stage." — what deactivating leaves behind. */
function leadCountText(count: number): string {
  if (count === 0) return 'No lead is in this stage.';
  return count === 1 ? '1 lead is in this stage.' : `${String(count)} leads are in this stage.`;
}

/**
 * "Deactivate" / "Activate" of one OPEN stage with its confirm dialog, which shows how many leads
 * are in the stage. The dialog stays open while saving and shows the server's message if it
 * refuses (e.g. the last active open stage). Wrap it in `<Can permission="masters.company.edit">`.
 */
export function LeadStageActiveButton({ stage }: { stage: LeadStage }) {
  const [open, setOpen] = useState(false);
  const setActive = leadStageApi.useSetActive(stage.id);
  const deactivating = stage.isActive;
  const action = deactivating ? 'Deactivate' : 'Activate';

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (setActive.isPending) return;
        setOpen(next);
        if (!next) setActive.reset();
      }}
    >
      <AlertDialogTrigger asChild>
        <Button
          variant={deactivating ? 'destructive' : 'outline'}
          size="sm"
          aria-label={`${action} ${stage.name}`}
        >
          {action}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {action} the stage {stage.name}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            {deactivating
              ? `${leadCountText(stage.leadCount)} Those leads keep it, but it can no longer be chosen and leaves the board. You can activate it again at any time.`
              : 'It can be chosen for leads again and comes back on the board.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <FormAlert
          message={
            setActive.isError ? serverFormErrors(setActive.error, { fields: [] }).form : null
          }
        />
        <AlertDialogFooter>
          <AlertDialogCancel disabled={setActive.isPending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant={deactivating ? 'destructive' : 'default'}
            disabled={setActive.isPending}
            onClick={(event) => {
              // Keep the dialog open until the server answered.
              event.preventDefault();
              setActive.mutate(!deactivating, {
                onSuccess: () => {
                  setOpen(false);
                },
              });
            }}
          >
            {setActive.isPending ? `${deactivating ? 'Deactivating' : 'Activating'}…` : action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
