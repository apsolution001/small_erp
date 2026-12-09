import type { PermissionKey, Role } from '@erp/shared';
import { Link, useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field';
import { useAppForm } from '@/core/forms/app-form';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors, type ServerFormErrorOptions } from '@/core/forms/server-errors';
import { useFieldProps } from '@/core/forms/use-field-props';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { AdminRoleNote } from './AdminRoleNote';
import { normalisePermissions } from './permission-grid';
import { PermissionGrid } from './PermissionGrid';
import { roleApi, rolePaths } from './roles.api';

/** Form values: the typed name and the ticked permission keys. */
interface RoleFormValues {
  name: string;
  permissions: PermissionKey[];
}

const EMPTY: RoleFormValues = { name: '', permissions: [] };
const ERRORS: ServerFormErrorOptions = { fields: ['name', 'permissions'] };

function toFormValues(role: Role): RoleFormValues {
  return { name: role.name, permissions: normalisePermissions(role.permissions) };
}

/** `/settings/roles/new`. */
export function RoleCreatePage() {
  return <RoleForm role={null} />;
}

/** `/settings/roles/:id/edit`: loads the role, then the same form (not for the Admin role). */
export function RoleEditPage() {
  const id = useRecordId();
  const query = roleApi.useRecord(id);

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={rolePaths.list}
        backLabel="All roles"
      />
    );
  }
  if (query.data.isAdmin) return <AdminRoleReadOnly role={query.data} />;
  // Keyed by id: the form starts from this role's values and is not reset by refetches.
  return <RoleForm key={query.data.id} role={query.data} />;
}

/** The Admin role can't be edited (the API refuses it); say so instead of showing a form. */
function AdminRoleReadOnly({ role }: { role: Role }) {
  return (
    <div className="flex max-w-xl flex-col items-start gap-4">
      <PageHeader title={role.name} />
      <AdminRoleNote />
      <Button asChild>
        <Link to={rolePaths.view(role.id)}>Back to the role</Link>
      </Button>
    </div>
  );
}

/** The permission grid as a form field, with the tick rule hint and the server's message. */
function PermissionGridField() {
  const props = useFieldProps<PermissionKey[]>(true);

  return (
    <FieldSet data-invalid={props.invalid || undefined}>
      <FieldLegend>Permissions</FieldLegend>
      <FieldDescription id={props.descriptionId}>
        Ticking any action also ticks View. Unticking View clears that screen&apos;s other actions.
      </FieldDescription>
      <PermissionGrid
        value={props.value}
        invalid={props.invalid}
        describedBy={props.describedBy}
        onChange={props.onChange}
      />
      <FieldError id={props.errorId} errors={props.messages.map((message) => ({ message }))} />
    </FieldSet>
  );
}

/** Create + edit form: name and ticked permissions. After saving, the role's View page opens. */
function RoleForm({ role }: { role: Role | null }) {
  const navigate = useNavigate();
  const create = roleApi.useCreate();
  const update = roleApi.useUpdate(role?.id ?? '');
  const save = role === null ? create : update;
  const form = useAppForm({
    defaultValues: role === null ? EMPTY : toFormValues(role),
    onSubmit: async ({ value, formApi }) => {
      let saved: Role;
      try {
        saved = await save.mutateAsync({
          name: value.name,
          permissions: normalisePermissions(value.permissions),
        });
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, ERRORS).fields);
        return;
      }
      await navigate(rolePaths.view(saved.id), { replace: true });
    },
  });
  const formError = save.isError ? serverFormErrors(save.error, ERRORS).form : null;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={role === null ? 'New role' : `Edit ${role.name}`} />
      <Card>
        <CardContent>
          <form.AppForm>
            <form.Form>
              <FieldGroup>
                <FormAlert message={formError} />
                <form.AppField name="name">
                  {(field) => <field.TextField label="Name" required />}
                </form.AppField>
                <form.AppField name="permissions">{() => <PermissionGridField />}</form.AppField>
                <form.FormActions
                  cancelTo={role === null ? rolePaths.list : rolePaths.view(role.id)}
                />
              </FieldGroup>
            </form.Form>
          </form.AppForm>
        </CardContent>
      </Card>
    </div>
  );
}
