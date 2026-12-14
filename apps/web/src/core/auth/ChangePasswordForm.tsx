import type { ChangePasswordRequest } from '@erp/shared';
import type { ReactNode } from 'react';
import { Field, FieldGroup } from '@/components/ui/field';
import { useAppForm } from '../forms/app-form';
import { applyServerFieldErrors } from '../forms/field-errors';
import { FormAlert } from '../forms/FormAlert';
import { serverFormErrors, type ServerFormErrorOptions } from '../forms/server-errors';
import { useChangePassword } from './auth.api';
import { useAuthenticatedSession } from './session-context';

const EMPTY: ChangePasswordRequest = { currentPassword: '', newPassword: '' };
const ERRORS: ServerFormErrorOptions = { fields: ['currentPassword', 'newPassword'] };

/**
 * Current + new password, used by the forced change-password page (after an admin reset) and the
 * Security page. `onChanged` runs after a successful change; `actions` sit next to the button.
 */
export function ChangePasswordForm({
  onChanged,
  actions,
  alerts,
}: {
  onChanged: () => Promise<void> | void;
  actions?: ReactNode;
  /** Extra messages above the fields (e.g. a failed logout). */
  alerts?: ReactNode;
}) {
  const { user } = useAuthenticatedSession();
  const changePassword = useChangePassword();
  const form = useAppForm({
    defaultValues: EMPTY,
    onSubmit: async ({ value, formApi }) => {
      try {
        await changePassword.mutateAsync(value);
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, ERRORS).fields);
        return;
      }
      formApi.reset();
      await onChanged();
    },
  });
  const formError = changePassword.isError
    ? serverFormErrors(changePassword.error, ERRORS).form
    : null;

  return (
    <form.AppForm>
      <form.Form>
        {/* Tells password managers which account the new password belongs to. */}
        <input type="email" autoComplete="username" value={user.email} readOnly hidden />
        <FieldGroup>
          <FormAlert message={formError} />
          {alerts}
          <form.AppField name="currentPassword">
            {(field) => (
              <field.TextField
                label={user.mustChangePassword ? 'Temporary password' : 'Current password'}
                type="password"
                autoComplete="current-password"
                required
              />
            )}
          </form.AppField>
          <form.AppField name="newPassword">
            {(field) => (
              <field.TextField
                label="New password"
                type="password"
                autoComplete="new-password"
                required
              />
            )}
          </form.AppField>
          <Field>
            <form.SubmitButton label="Change password" pendingLabel="Changing password…" />
            {actions}
          </Field>
        </FieldGroup>
      </form.Form>
    </form.AppForm>
  );
}
