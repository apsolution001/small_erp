import type { CompanyUser } from '@erp/shared';
import { useNavigate } from 'react-router';
import { Card, CardContent } from '@/components/ui/card';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { useAppForm } from '@/core/forms/app-form';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors, type ServerFormErrorOptions } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { TEMPORARY_PASSWORD_NOTE } from './temporary-password';
import { userPaths, usersApi } from './users.api';

/** Form values: the text the user typed (the backend trims, normalises and validates). */
interface CreateUserValues {
  name: string;
  email: string;
  mobile: string;
  roleId: string;
  temporaryPassword: string;
}

interface EditUserValues {
  name: string;
  mobile: string;
  roleId: string;
}

const EMPTY: CreateUserValues = {
  name: '',
  email: '',
  mobile: '',
  roleId: '',
  temporaryPassword: '',
};
const CREATE_ERRORS: ServerFormErrorOptions = {
  fields: ['name', 'email', 'mobile', 'roleId', 'temporaryPassword'],
  codeToField: { email_taken: 'email' },
};
const EDIT_ERRORS: ServerFormErrorOptions = { fields: ['name', 'mobile', 'roleId'] };

function toEditValues(user: CompanyUser): EditUserValues {
  return { name: user.name, mobile: user.mobile ?? '', roleId: user.role.id };
}

/** `/settings/users/new`: adds a user with a temporary password; their View page opens after. */
export function UserCreatePage() {
  const navigate = useNavigate();
  const create = usersApi.useCreate();
  const form = useAppForm({
    defaultValues: EMPTY,
    onSubmit: async ({ value, formApi }) => {
      let saved: CompanyUser;
      try {
        saved = await create.mutateAsync(value);
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, CREATE_ERRORS).fields);
        return;
      }
      await navigate(userPaths.view(saved.id), { replace: true });
    },
  });
  const formError = create.isError ? serverFormErrors(create.error, CREATE_ERRORS).form : null;

  return (
    <div className="flex max-w-xl flex-col gap-4">
      <PageHeader title="New user" />
      <Card>
        <CardContent>
          <form.AppForm>
            <form.Form>
              <FieldGroup>
                <FormAlert message={formError} />
                <form.AppField name="name">
                  {(field) => <field.TextField label="Name" required />}
                </form.AppField>
                <form.AppField name="email">
                  {(field) => (
                    <field.TextField
                      label="Email"
                      type="email"
                      required
                      description="The user logs in with this email. It can't be changed later."
                    />
                  )}
                </form.AppField>
                <form.AppField name="mobile">
                  {(field) => <field.TextField label="Mobile" type="tel" />}
                </form.AppField>
                <form.AppField name="roleId">
                  {(field) => (
                    <field.ComboboxField
                      label="Role"
                      source={usersApi.roleOptions}
                      placeholder="Choose a role"
                    />
                  )}
                </form.AppField>
                <form.AppField name="temporaryPassword">
                  {(field) => (
                    <field.TextField
                      label="Temporary password"
                      required
                      description={TEMPORARY_PASSWORD_NOTE}
                    />
                  )}
                </form.AppField>
                <form.FormActions cancelTo={userPaths.list} />
              </FieldGroup>
            </form.Form>
          </form.AppForm>
        </CardContent>
      </Card>
    </div>
  );
}

/** `/settings/users/:id/edit`: loads the user, then the edit form. */
export function UserEditPage() {
  const id = useRecordId();
  const query = usersApi.useRecord(id);

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={userPaths.list}
        backLabel="All users"
      />
    );
  }
  // Keyed by id: the form starts from this user's values and is not reset by refetches.
  return <UserEditForm key={query.data.id} user={query.data} />;
}

/** Name, mobile and role. The email is the login, so it is shown read-only. */
function UserEditForm({ user }: { user: CompanyUser }) {
  const navigate = useNavigate();
  const update = usersApi.useUpdate(user.id);
  const form = useAppForm({
    defaultValues: toEditValues(user),
    onSubmit: async ({ value, formApi }) => {
      try {
        await update.mutateAsync(value);
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, EDIT_ERRORS).fields);
        return;
      }
      await navigate(userPaths.view(user.id), { replace: true });
    },
  });
  const formError = update.isError ? serverFormErrors(update.error, EDIT_ERRORS).form : null;

  return (
    <div className="flex max-w-xl flex-col gap-4">
      <PageHeader title={`Edit ${user.name}`} />
      <Card>
        <CardContent>
          <form.AppForm>
            <form.Form>
              <FieldGroup>
                <FormAlert message={formError} />
                <Field>
                  <FieldLabel htmlFor="email">Email</FieldLabel>
                  <Input id="email" type="email" value={user.email} readOnly disabled />
                  <FieldDescription>The email is the login and can't be changed.</FieldDescription>
                </Field>
                <form.AppField name="name">
                  {(field) => <field.TextField label="Name" required />}
                </form.AppField>
                <form.AppField name="mobile">
                  {(field) => <field.TextField label="Mobile" type="tel" />}
                </form.AppField>
                <form.AppField name="roleId">
                  {(field) => (
                    <field.ComboboxField
                      label="Role"
                      source={usersApi.roleOptions}
                      placeholder="Choose a role"
                    />
                  )}
                </form.AppField>
                <form.FormActions cancelTo={userPaths.view(user.id)} />
              </FieldGroup>
            </form.Form>
          </form.AppForm>
        </CardContent>
      </Card>
    </div>
  );
}
