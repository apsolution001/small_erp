import {
  LEAD_SOURCES,
  editableLeadStatusSchema,
  LEAD_STATUSES,
  type LeadDetail,
} from '@erp/shared';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ContactPersonsEditor } from '@/components/contact-persons/ContactPersonsEditor';
import type { DuplicateExclude } from '@/components/duplicate-warning/contact-duplicates.api';
import { DuplicateCheckedTextField } from '@/components/duplicate-warning/DuplicateCheckedTextField';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { FieldGroup } from '@/components/ui/field';
import { useAuthenticatedSession } from '@/core/auth/session-context';
import { useAppForm } from '@/core/forms/app-form';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { FormAlert } from '@/core/forms/FormAlert';
import { recordOptions } from '@/core/forms/select-options';
import { serverFormErrors } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { leadApi, leadPaths } from './lead.api';
import {
  emptyLeadValues,
  LEAD_FORM_ERRORS,
  toLeadFormValues,
  toLeadRequest,
  type LeadFormValues,
} from './lead-form';
import { userOptions } from './user-options';

const SOURCE_OPTIONS = recordOptions(LEAD_SOURCES);
/** Only the statuses a user may set; Converted is set by "Convert to customer". */
const STATUS_OPTIONS = editableLeadStatusSchema.options.map((status) => ({
  value: status,
  label: LEAD_STATUSES[status],
}));

/** `/crm/leads/new`. */
export function LeadCreatePage() {
  return <LeadForm lead={null} />;
}

/** `/crm/leads/:id/edit`: loads the lead, then the same form. A converted lead is not edited. */
export function LeadEditPage() {
  const id = useRecordId();
  const query = leadApi.useRecord(id);

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={leadPaths.list}
        backLabel="All leads"
      />
    );
  }
  if (query.data.status === 'CONVERTED') {
    return (
      <div className="flex max-w-xl flex-col items-start gap-4">
        <h1 className="font-heading text-2xl font-semibold">Lead converted</h1>
        <p className="text-muted-foreground">
          This lead became a customer, so it can no longer be changed.
        </p>
        <Button asChild>
          <Link to={leadPaths.view(query.data.id)}>Back to the lead</Link>
        </Button>
      </div>
    );
  }
  // Keyed by id: the form starts from this record's values and is not reset by refetches.
  return <LeadForm key={query.data.id} lead={query.data} />;
}

/** Create + edit form. After saving, the lead's View page opens. */
function LeadForm({ lead }: { lead: LeadDetail | null }) {
  const navigate = useNavigate();
  const session = useAuthenticatedSession();
  const create = leadApi.useCreate();
  const update = leadApi.useUpdate(lead?.id ?? '');
  const save = lead === null ? create : update;
  // Fixed at mount: later refetches of the record never overwrite typing.
  const [defaultValues] = useState<LeadFormValues>(() =>
    lead === null ? emptyLeadValues(session.user.id) : toLeadFormValues(lead),
  );
  const form = useAppForm({
    defaultValues,
    onSubmit: async ({ value, formApi }) => {
      let saved: LeadDetail;
      try {
        saved = await save.mutateAsync(toLeadRequest(value));
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, LEAD_FORM_ERRORS).fields);
        return;
      }
      await navigate(leadPaths.view(saved.id), { replace: true });
    },
  });
  const formError = save.isError ? serverFormErrors(save.error, LEAD_FORM_ERRORS).form : null;
  // The duplicate mobile / email hints never name this lead or its own people.
  const duplicateExclude: DuplicateExclude | null =
    lead === null ? null : { type: 'LEAD', id: lead.id };

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <PageHeader title={lead === null ? 'New lead' : `Edit ${lead.personName}`} />
      <form.AppForm>
        <form.Form>
          <div className="flex flex-col gap-4">
            <FormAlert message={formError} />
            <Card>
              <CardHeader>
                <CardTitle>Details</CardTitle>
              </CardHeader>
              <CardContent>
                <FieldGroup>
                  <form.AppField name="personName">
                    {(field) => <field.TextField label="Person name" required />}
                  </form.AppField>
                  <form.AppField name="companyName">
                    {(field) => <field.TextField label="Company name" />}
                  </form.AppField>
                  <form.AppField name="mobile">
                    {() => (
                      <DuplicateCheckedTextField
                        label="Mobile"
                        check="mobile"
                        exclude={duplicateExclude}
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="email">
                    {() => (
                      <DuplicateCheckedTextField
                        label="Email"
                        check="email"
                        exclude={duplicateExclude}
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="source">
                    {(field) => (
                      <field.SelectField
                        label="Source"
                        options={SOURCE_OPTIONS}
                        placeholder="Choose a source"
                        required
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="status">
                    {(field) => (
                      <field.SelectField
                        label="Status"
                        options={STATUS_OPTIONS}
                        placeholder="Choose a status"
                        required
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="assignedToId">
                    {(field) => (
                      <field.ComboboxField
                        label="Assigned to"
                        source={userOptions}
                        placeholder="Nobody"
                        clearable
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="notes">
                    {(field) => <field.TextareaField label="Notes" />}
                  </form.AppField>
                </FieldGroup>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Other contact persons</CardTitle>
                <CardDescription>
                  More people at this lead. The person above is the main one.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form.AppField name="contactPersons" mode="array">
                  {() => (
                    <ContactPersonsEditor withPrimary={false} duplicateExclude={duplicateExclude} />
                  )}
                </form.AppField>
              </CardContent>
            </Card>
            <form.FormActions cancelTo={lead === null ? leadPaths.list : leadPaths.view(lead.id)} />
          </div>
        </form.Form>
      </form.AppForm>
    </div>
  );
}
