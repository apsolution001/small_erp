import type { IssuedPassword } from '@erp/shared';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldGroup } from '@/components/ui/field';
import { useAppForm } from '@/core/forms/app-form';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors, type ServerFormErrorOptions } from '@/core/forms/server-errors';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { PageHeader } from '@/core/page/PageHeader';
import { TemporaryPasswordField } from '../components/TemporaryPasswordField';
import { PLATFORM_PATHS } from '../platform-paths';
import { useAddTeamMember } from './team.api';

const ERRORS: ServerFormErrorOptions = {
  fields: ['name', 'email'],
  codeToField: { email_taken: 'email' },
};

/**
 * `/platform/team/new`: add a Cipherverse team member. After saving, their temporary password is
 * shown ONCE; leaving the page drops it.
 */
export function AddTeamMemberPage() {
  const add = useAddTeamMember();

  if (add.data !== undefined) {
    return (
      <AddedTeamMember
        result={add.data}
        onAddAnother={() => {
          add.reset();
        }}
      />
    );
  }
  return <AddTeamMemberForm add={add} />;
}

function AddTeamMemberForm({ add }: { add: ReturnType<typeof useAddTeamMember> }) {
  const form = useAppForm({
    defaultValues: { name: '', email: '' },
    onSubmit: async ({ value, formApi }) => {
      try {
        await add.mutateAsync(value);
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, ERRORS).fields);
      }
    },
  });
  const formError = add.isError ? serverFormErrors(add.error, ERRORS).form : null;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Add team member"
        description="They can do everything in this panel, including managing the team."
      />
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
                      description="Their login. It can't be changed later."
                    />
                  )}
                </form.AppField>
                <form.FormActions
                  label="Add team member"
                  pendingLabel="Adding…"
                  cancelTo={PLATFORM_PATHS.team}
                />
              </FieldGroup>
            </form.Form>
          </form.AppForm>
        </CardContent>
      </Card>
    </div>
  );
}

function AddedTeamMember({
  result,
  onAddAnother,
}: {
  result: IssuedPassword;
  onAddAnother: () => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Team member added" />
      <Card>
        <CardHeader>
          <CardTitle>Their login</CardTitle>
          <CardDescription>
            Copy the temporary password now: it is not shown again. If it is lost, reset the
            password from the Team list.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <DetailList>
              <DetailItem label="Email">{result.email}</DetailItem>
            </DetailList>
            <TemporaryPasswordField password={result.temporaryPassword} />
            <Field orientation="horizontal">
              <Button asChild>
                <Link to={PLATFORM_PATHS.team}>Open team</Link>
              </Button>
              <Button variant="outline" onClick={onAddAnother}>
                Add another
              </Button>
            </Field>
          </FieldGroup>
        </CardContent>
      </Card>
    </div>
  );
}
