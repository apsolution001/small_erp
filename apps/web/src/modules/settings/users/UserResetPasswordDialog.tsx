import type { CompanyUser } from '@erp/shared';
import { useState } from 'react';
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
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors, type ServerFormErrorOptions } from '@/core/forms/server-errors';
import { TEMPORARY_PASSWORD_NOTE } from './temporary-password';
import { usersApi } from './users.api';

const ERRORS: ServerFormErrorOptions = { fields: ['temporaryPassword'] };

/**
 * "Reset password" button and dialog: the admin types a temporary password; the API forces a
 * change at next login and ends every session of the user. Wrap it in
 * `<Can permission="settings.users.edit">`.
 */
export function UserResetPasswordDialog({ user }: { user: CompanyUser }) {
  const [open, setOpen] = useState(false);
  const reset = usersApi.useResetPassword(user.id);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (reset.isPending) return;
        setOpen(next);
        if (!next) reset.reset();
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline">Reset password</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Reset password of {user.name}?</DialogTitle>
          <DialogDescription>
            They will be logged out everywhere and must change this password at their next login.
          </DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so every opening starts with an empty field. */}
        <ResetPasswordForm
          reset={reset}
          onDone={() => {
            setOpen(false);
            reset.reset();
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function ResetPasswordForm({
  reset,
  onDone,
}: {
  reset: ReturnType<typeof usersApi.useResetPassword>;
  onDone: () => void;
}) {
  const form = useAppForm({
    defaultValues: { temporaryPassword: '' },
    onSubmit: async ({ value, formApi }) => {
      try {
        await reset.mutateAsync(value);
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, ERRORS).fields);
        return;
      }
      onDone();
    },
  });
  const formError = reset.isError ? serverFormErrors(reset.error, ERRORS).form : null;

  return (
    <form.AppForm>
      <form.Form>
        <FieldGroup>
          <FormAlert message={formError} />
          <form.AppField name="temporaryPassword">
            {(field) => (
              <field.TextField
                label="Temporary password"
                required
                description={TEMPORARY_PASSWORD_NOTE}
              />
            )}
          </form.AppField>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline" disabled={reset.isPending}>
                Cancel
              </Button>
            </DialogClose>
            <form.SubmitButton label="Reset password" pendingLabel="Resetting…" />
          </DialogFooter>
        </FieldGroup>
      </form.Form>
    </form.AppForm>
  );
}
