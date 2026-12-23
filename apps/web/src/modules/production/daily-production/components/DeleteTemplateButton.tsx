import type { ProductionTemplate } from '@erp/shared';
import { useNavigate } from 'react-router';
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
import { dailyProductionPaths, useDeleteProductionTemplate } from '../daily-production.api';

/** Deletes the template the form was opened from, then goes back to the list. */
export function DeleteTemplateButton({ template }: { template: ProductionTemplate }) {
  const navigate = useNavigate();
  const remove = useDeleteProductionTemplate(template.id);

  return (
    <AlertDialog
      onOpenChange={(next) => {
        if (!next) remove.reset();
      }}
    >
      <AlertDialogTrigger asChild>
        <Button type="button" variant="outline">
          Delete template
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{`Delete the template ${template.name}?`}</AlertDialogTitle>
          <AlertDialogDescription>
            Production entries made from it stay as they are.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <FormAlert
          message={remove.isError ? serverFormErrors(remove.error, { fields: [] }).form : null}
        />
        <AlertDialogFooter>
          <AlertDialogCancel disabled={remove.isPending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={remove.isPending}
            onClick={(event) => {
              // Keep the dialog open until the server answered.
              event.preventDefault();
              remove.mutate(undefined, {
                onSuccess: () => void navigate(dailyProductionPaths.list, { replace: true }),
              });
            }}
          >
            {remove.isPending ? 'Deleting…' : 'Delete'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
