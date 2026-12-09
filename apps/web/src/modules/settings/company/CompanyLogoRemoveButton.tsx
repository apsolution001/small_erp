import { Trash2 } from 'lucide-react';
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
import { useRemoveCompanyLogo } from './company-logo.api';

/**
 * "Remove logo" with its confirm dialog. The dialog stays open while removing and shows the
 * server's message if it refuses (same pattern as `ActiveToggleButton`).
 */
export function CompanyLogoRemoveButton() {
  const remove = useRemoveCompanyLogo();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = remove.isPending;

  const confirm = async () => {
    setError(null);
    try {
      await remove.mutateAsync();
      setOpen(false);
    } catch (caught) {
      setError(serverFormErrors(caught, { fields: [] }).form);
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
        <Button type="button" variant="outline">
          <Trash2 />
          Remove logo
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Remove the company logo?</AlertDialogTitle>
          <AlertDialogDescription>
            The logo will no longer show in the app or on new documents. You can upload a logo again
            at any time.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <FormAlert message={error} />
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={pending}
            onClick={(event) => {
              // Keep the dialog open until the server answered.
              event.preventDefault();
              void confirm();
            }}
          >
            {pending ? 'Removing…' : 'Remove logo'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
