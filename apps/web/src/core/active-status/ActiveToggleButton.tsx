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
import { FormAlert } from '../forms/FormAlert';
import { serverFormErrors } from '../forms/server-errors';
import { activeToggleTexts } from './active-status';

/**
 * "Deactivate" / "Activate" button with its confirm dialog. The dialog stays open while saving and
 * shows the server's message if it refuses (e.g. `not_allowed`, `forbidden`). Wrap it in
 * `<Can permission="<screen>.deactivate">`.
 *
 *   <ActiveToggleButton entity="unit" recordName={uom.code} isActive={uom.isActive}
 *     onConfirm={(active) => setActive.mutateAsync(active)} />
 */
export function ActiveToggleButton({
  entity,
  recordName,
  isActive,
  onConfirm,
}: {
  /** What the record is, lower case: "unit", "customer". */
  entity: string;
  /** Shown in the question: the code or name. */
  recordName: string;
  isActive: boolean;
  /** Saves the new state (`true` = activate); rejects with the API error. */
  onConfirm: (active: boolean) => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const texts = activeToggleTexts(isActive, entity, recordName);

  const confirm = async () => {
    setPending(true);
    setError(null);
    try {
      await onConfirm(!isActive);
      setOpen(false);
    } catch (caught) {
      setError(serverFormErrors(caught, { fields: [] }).form);
    } finally {
      setPending(false);
    }
  };

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        setOpen(next);
        if (!next) setError(null);
      }}
    >
      <AlertDialogTrigger asChild>
        <Button variant={isActive ? 'destructive' : 'outline'}>{texts.action}</Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{texts.title}</AlertDialogTitle>
          <AlertDialogDescription>{texts.description}</AlertDialogDescription>
        </AlertDialogHeader>
        <FormAlert message={error} />
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant={isActive ? 'destructive' : 'default'}
            disabled={pending}
            onClick={(event) => {
              // Keep the dialog open until the server answered.
              event.preventDefault();
              void confirm();
            }}
          >
            {pending ? texts.pending : texts.action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
