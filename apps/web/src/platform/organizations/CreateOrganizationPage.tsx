import type { OrganizationCreateResult } from '@erp/shared';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldGroup } from '@/components/ui/field';
import { formatDate } from '@/components/document/document-format';
import { useAppForm } from '@/core/forms/app-form';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors, type ServerFormErrorOptions } from '@/core/forms/server-errors';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { PageHeader } from '@/core/page/PageHeader';
import { TemporaryPasswordField } from '../components/TemporaryPasswordField';
import { PLATFORM_PATHS } from '../platform-paths';
import {
  CREATE_ORGANIZATION_FIELDS,
  emptyCreateOrganizationValues,
  toCreateOrganizationInput,
} from './create-organization-form';
import { useCreateOrganization } from './organizations.api';

const ERRORS: ServerFormErrorOptions = {
  fields: CREATE_ORGANIZATION_FIELDS,
  codeToField: { email_taken: 'email' },
};

/**
 * `/platform/organizations/new`: create an organization for a free test or an early customer
 * (owner 2026-12-16), free until a date with a number of users, without a payment or receipt.
 * After saving, the Admin's temporary password is shown ONCE with a Copy button; leaving the page
 * drops it (the mutation is not cached).
 */
export function CreateOrganizationPage() {
  const create = useCreateOrganization();

  if (create.data !== undefined) {
    return (
      <CreatedOrganization
        result={create.data}
        onCreateAnother={() => {
          create.reset();
        }}
      />
    );
  }
  return <CreateOrganizationForm create={create} />;
}

function CreateOrganizationForm({ create }: { create: ReturnType<typeof useCreateOrganization> }) {
  const form = useAppForm({
    defaultValues: emptyCreateOrganizationValues(),
    onSubmit: async ({ value, formApi }) => {
      try {
        await create.mutateAsync(toCreateOrganizationInput(value));
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, ERRORS).fields);
      }
    },
  });
  const formError = create.isError ? serverFormErrors(create.error, ERRORS).form : null;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Create organization"
        description="For a free test or an early customer: free until a date, with a number of users. No payment or receipt is recorded."
      />
      <Card>
        <CardContent>
          <form.AppForm>
            <form.Form>
              <FieldGroup>
                <FormAlert message={formError} />
                <form.AppField name="companyName">
                  {(field) => <field.TextField label="Company name" required />}
                </form.AppField>
                <form.AppField name="name">
                  {(field) => (
                    <field.TextField
                      label="Admin name"
                      required
                      description="The first user. They are the organization's Admin."
                    />
                  )}
                </form.AppField>
                <form.AppField name="email">
                  {(field) => <field.TextField label="Admin email" type="email" required />}
                </form.AppField>
                <form.AppField name="mobile">
                  {(field) => <field.TextField label="Admin mobile (optional)" type="tel" />}
                </form.AppField>
                <form.AppField name="freeUntil">
                  {(field) => (
                    <field.DateField
                      label="Free until"
                      required
                      description="The last free day. After it, unless a payment is recorded, the organization becomes read-only at once (no grace days)."
                    />
                  )}
                </form.AppField>
                <form.AppField name="seats">
                  {(field) => (
                    <field.NumberField
                      label="Users (seats)"
                      decimals={0}
                      required
                      description="Active users allowed during the free period."
                    />
                  )}
                </form.AppField>
                <form.FormActions
                  label="Create organization"
                  pendingLabel="Creating…"
                  cancelTo={PLATFORM_PATHS.organizations}
                />
              </FieldGroup>
            </form.Form>
          </form.AppForm>
        </CardContent>
      </Card>
    </div>
  );
}

function CreatedOrganization({
  result,
  onCreateAnother,
}: {
  result: OrganizationCreateResult;
  onCreateAnother: () => void;
}) {
  const { subscription } = result;
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Organization created" />
      <Card>
        <CardHeader>
          <CardTitle>Admin login</CardTitle>
          <CardDescription>
            Copy the temporary password now: it is not shown again. If it is lost, reset the
            password from the organization's Users list.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <DetailList>
              <DetailItem label="Admin email">{result.adminEmail}</DetailItem>
              <DetailItem label="Free until">{formatDate(subscription.trialEndsOn)}</DetailItem>
              <DetailItem label="Users (seats)">{String(subscription.seats)}</DetailItem>
            </DetailList>
            <TemporaryPasswordField password={result.temporaryPassword} />
            <Field orientation="horizontal">
              <Button asChild>
                <Link to={PLATFORM_PATHS.organization(result.organizationId)}>
                  Open organization
                </Link>
              </Button>
              <Button variant="outline" onClick={onCreateAnother}>
                Create another
              </Button>
            </Field>
          </FieldGroup>
        </CardContent>
      </Card>
    </div>
  );
}
