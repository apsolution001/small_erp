import { useSelector } from '@tanstack/react-form';
import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { FieldGroup } from '@/components/ui/field';
import { useAppForm } from '@/core/forms/app-form';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { useFormContext } from '@/core/forms/form-context';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors, type ServerFormErrorOptions } from '@/core/forms/server-errors';

export interface ReasonDialogTexts {
  /** Trigger and submit label, e.g. "Suspend". */
  readonly action: string;
  /** While the server works, e.g. "Suspending…". */
  readonly pending: string;
  readonly title: string;
  readonly description: ReactNode;
  /** Label of the reason field. */
  readonly reasonLabel: string;
}

const ERRORS: ServerFormErrorOptions = { fields: ['reason'] };

/**
 * A platform action that needs a written reason (suspend an organization, cancel a payment): a
 * button that opens a dialog with one reason field. The backend validates the reason (required,
 * at most 500 characters); its message shows under the field. The dialog stays open while the
 * server works and closes on success.
 */
export function ReasonDialog({
  texts,
  destructive = false,
  size,
  icon,
  onSubmit,
}: {
  texts: ReasonDialogTexts;
  destructive?: boolean;
  size?: 'sm';
  icon?: ReactNode;
  /** Runs the action; rejects with the API error. */
  onSubmit: (reason: string) => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!pending) setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button
          variant={destructive ? 'destructive' : 'outline'}
          size={size}
          onClick={(event) => {
            // Inside a clickable row: open the dialog only.
            event.stopPropagation();
          }}
        >
          {icon}
          {texts.action}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{texts.title}</DialogTitle>
          <DialogDescription>{texts.description}</DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so every opening starts with an empty field. */}
        <ReasonForm
          texts={texts}
          destructive={destructive}
          onPendingChange={setPending}
          onSubmit={onSubmit}
          onDone={() => {
            setOpen(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function ReasonForm({
  texts,
  destructive,
  onPendingChange,
  onSubmit,
  onDone,
}: {
  texts: ReasonDialogTexts;
  destructive: boolean;
  onPendingChange: (pending: boolean) => void;
  onSubmit: (reason: string) => Promise<unknown>;
  onDone: () => void;
}) {
  const [formError, setFormError] = useState<string | null>(null);
  const form = useAppForm({
    defaultValues: { reason: '' },
    onSubmit: async ({ value, formApi }) => {
      setFormError(null);
      onPendingChange(true);
      try {
        await onSubmit(value.reason);
      } catch (error) {
        const errors = serverFormErrors(error, ERRORS);
        applyServerFieldErrors(formApi, errors.fields);
        setFormError(errors.form);
        return;
      } finally {
        onPendingChange(false);
      }
      onDone();
    },
  });

  return (
    <form.AppForm>
      <form.Form>
        <FieldGroup>
          <FormAlert message={formError} />
          <form.AppField name="reason">
            {(field) => <field.TextareaField label={texts.reasonLabel} required />}
          </form.AppField>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Close
              </Button>
            </DialogClose>
            {destructive ? (
              <DestructiveSubmit texts={texts} />
            ) : (
              <form.SubmitButton label={texts.action} pendingLabel={texts.pending} />
            )}
          </DialogFooter>
        </FieldGroup>
      </form.Form>
    </form.AppForm>
  );
}

/** The red submit of a destructive reason dialog (the shared SubmitButton has only one look). */
function DestructiveSubmit({ texts }: { texts: ReasonDialogTexts }) {
  const form = useFormContext();
  const isSubmitting = useSelector(form.store, (state) => state.isSubmitting);
  return (
    <Button type="submit" variant="destructive" disabled={isSubmitting} aria-busy={isSubmitting}>
      {isSubmitting ? texts.pending : texts.action}
    </Button>
  );
}
