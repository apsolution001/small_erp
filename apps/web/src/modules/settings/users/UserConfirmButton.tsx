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

export interface UserConfirmTexts {
  /** Button and confirm label, e.g. "Log out everywhere". */
  action: string;
  /** Confirm label while saving, e.g. "Logging out…". */
  pending: string;
  title: string;
  description: string;
}

/**
 * A user action behind a confirm dialog (log out everywhere, deactivate, activate). The dialog
 * stays open while saving and shows the server's message when it refuses (`not_allowed`: the last
 * Admin, an Admin user, yourself). Wrap it in `<Can>`.
 *
 * The shared `ActiveToggleButton` is not used: its texts describe master records ("no longer
 * offered when choosing …"), not what deactivating a user does (no login, sessions end).
 */
export function UserConfirmButton({
  texts,
  destructive = false,
  onConfirm,
}: {
  texts: UserConfirmTexts;
  destructive?: boolean;
  /** Runs the action; rejects with the API error. */
  onConfirm: () => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    setPending(true);
    setError(null);
    try {
      await onConfirm();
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
        <Button variant={destructive ? 'destructive' : 'outline'}>{texts.action}</Button>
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
            variant={destructive ? 'destructive' : 'default'}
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
