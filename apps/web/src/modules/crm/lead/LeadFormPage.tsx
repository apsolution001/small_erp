import { LEAD_SOURCES, type LeadDetail } from '@erp/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { ContactPersonsEditor } from '@/components/contact-persons/ContactPersonsEditor';
import type { DuplicateExclude } from '@/components/duplicate-warning/contact-duplicates.api';
import { DuplicateCheckedTextField } from '@/components/duplicate-warning/DuplicateCheckedTextField';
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
import { usePermission } from '@/core/permissions/use-permission';
import { customerApi } from '@/modules/masters/customer/customer.api';
import { leadStageApi } from '../lead-stage/lead-stage.api';
import { firstOpenStage, leadStageOptions } from '../lead-stage/lead-stage-display';
import { leadApi, leadDisplayName, leadPaths } from './lead.api';
import { fetchCustomerDetail } from './lead-customer';
import {
  customerPrefill,
  emptyLeadValues,
  LEAD_FORM_ERRORS,
  toLeadFormValues,
  toLeadRequest,
  type LeadFormValues,
} from './lead-form';
import { userOptions } from './user-options';

const SOURCE_OPTIONS = recordOptions(LEAD_SOURCES);

/** `/crm/leads/new`. */
export function LeadCreatePage() {
  return <LeadForm lead={null} />;
}

/**
 * `/crm/leads/:id/edit`: loads the lead, then the same form. A lead stays editable after it got a
 * customer (converted or chosen); only its customer link is fixed.
 */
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
  // Keyed by id: the form starts from this record's values and is not reset by refetches.
  return <LeadForm key={query.data.id} lead={query.data} />;
}

/** Create + edit form. After saving, the lead's View page opens. */
function LeadForm({ lead }: { lead: LeadDetail | null }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const session = useAuthenticatedSession();
  const canReadCustomers = usePermission('masters.customer.view');
  const stages = leadStageApi.useStages();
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

  /** The chosen customer fills in the person fields still empty (only a prefill: never blocks). */
  const prefillFromCustomer = async (customerId: string) => {
    if (!canReadCustomers || customerId === '') return;
    let customer;
    try {
      customer = await fetchCustomerDetail(queryClient, customerId);
    } catch {
      return;
    }
    if (form.getFieldValue('customerId') !== customerId) return;
    const changes = customerPrefill(form.state.values, customer);
    for (const [field, value] of Object.entries(changes) as [keyof typeof changes, string][]) {
      form.setFieldValue(field, value);
    }
  };

  const formError = save.isError ? serverFormErrors(save.error, LEAD_FORM_ERRORS).form : null;
  // The duplicate mobile / email hints never name this lead or its own people.
  const duplicateExclude: DuplicateExclude | null =
    lead === null ? null : { type: 'LEAD', id: lead.id };
  // A saved lead's customer never changes (the API refuses); a new lead may pick one.
  const customerFixed = lead !== null && lead.customer !== null;
  const stageOptions = leadStageOptions(stages.data ?? [], lead?.stage ?? null);
  const defaultStage = firstOpenStage(stages.data ?? []);

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <PageHeader title={lead === null ? 'New lead' : `Edit ${leadDisplayName(lead)}`} />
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
                  <form.AppField name="title">
                    {(field) => (
                      <field.TextField
                        label="Title"
                        description="What the deal is, e.g. “500 kg MS rods”. Optional."
                      />
                    )}
                  </form.AppField>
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
                  <form.AppField
                    name="customerId"
                    listeners={{
                      onChange: ({ value }) => {
                        void prefillFromCustomer(value);
                      },
                    }}
                  >
                    {(field) => (
                      <field.ComboboxField
                        label="For existing customer"
                        source={customerApi.options}
                        placeholder="New person (not a customer yet)"
                        description={
                          customerFixed
                            ? 'This lead belongs to this customer; it cannot be changed.'
                            : 'For repeat business: fills in the empty person fields above. Leave empty for a new person.'
                        }
                        clearable
                        disabled={customerFixed}
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="stageId">
                    {(field) => (
                      <field.SelectField
                        label="Stage"
                        options={stageOptions}
                        placeholder={
                          defaultStage === null
                            ? 'First open stage'
                            : `${defaultStage.name} (first open stage)`
                        }
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="expectedValue">
                    {(field) => <field.NumberField label="Expected value" decimals={2} />}
                  </form.AppField>
                  <form.AppField name="expectedCloseDate">
                    {(field) => <field.DateField label="Expected close date" />}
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
