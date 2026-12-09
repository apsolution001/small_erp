import { OPPORTUNITY_STAGES, type Opportunity } from '@erp/shared';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Card, CardContent } from '@/components/ui/card';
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
import { customerApi } from '@/modules/masters/customer/customer.api';
import { DateField } from './DateField';
import { opportunityApi, opportunityPaths } from './opportunity.api';
import {
  emptyOpportunityValues,
  OPPORTUNITY_FORM_ERRORS,
  placePartyError,
  toOpportunityFormValues,
  toOpportunityRequest,
  type OpportunityFormValues,
} from './opportunity-form';
import { PartyTypeField } from './PartyTypeField';

const STAGE_OPTIONS = recordOptions(OPPORTUNITY_STAGES);

/** `/crm/opportunities/new`: owned by the logged-in user unless changed. */
export function OpportunityCreatePage() {
  return <OpportunityForm opportunity={null} />;
}

/** `/crm/opportunities/:id/edit`: loads the opportunity, then the same form. */
export function OpportunityEditPage() {
  const id = useRecordId();
  const query = opportunityApi.useRecord(id);

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={opportunityPaths.list}
        backLabel="All opportunities"
      />
    );
  }
  // Keyed by id: the form starts from this record's values and is not reset by refetches.
  return <OpportunityForm key={query.data.id} opportunity={query.data} />;
}

/** Create + edit form. After saving, the opportunity's View page opens. */
function OpportunityForm({ opportunity }: { opportunity: Opportunity | null }) {
  const navigate = useNavigate();
  const { user } = useAuthenticatedSession();
  const create = opportunityApi.useCreate();
  const update = opportunityApi.useUpdate(opportunity?.id ?? '');
  const save = opportunity === null ? create : update;
  // Fixed at mount: later refetches of the record never overwrite typing.
  const [defaultValues] = useState<OpportunityFormValues>(() =>
    opportunity === null ? emptyOpportunityValues(user.id) : toOpportunityFormValues(opportunity),
  );
  const form = useAppForm({
    defaultValues,
    onSubmit: async ({ value, formApi }) => {
      let saved: Opportunity;
      try {
        saved = await save.mutateAsync(toOpportunityRequest(value));
      } catch (error) {
        const { fields } = serverFormErrors(error, OPPORTUNITY_FORM_ERRORS);
        applyServerFieldErrors(formApi, placePartyError(fields, value.partyType));
        return;
      }
      await navigate(opportunityPaths.view(saved.id), { replace: true });
    },
  });
  const formError = save.isError
    ? serverFormErrors(save.error, OPPORTUNITY_FORM_ERRORS).form
    : null;

  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <PageHeader title={opportunity === null ? 'New opportunity' : `Edit ${opportunity.title}`} />
      <form.AppForm>
        <form.Form>
          <div className="flex flex-col gap-4">
            <FormAlert message={formError} />
            <Card>
              <CardContent>
                <FieldGroup>
                  <form.AppField name="title">
                    {(field) => <field.TextField label="Title" required />}
                  </form.AppField>
                  <form.AppField name="partyType">
                    {() => <PartyTypeField label="For" />}
                  </form.AppField>
                  <form.Subscribe selector={(state) => state.values.partyType}>
                    {(partyType) =>
                      partyType === 'lead' ? (
                        <form.AppField name="leadId">
                          {(field) => (
                            <field.ComboboxField
                              label="Lead"
                              source={opportunityApi.leadOptions}
                              placeholder="Choose a lead"
                            />
                          )}
                        </form.AppField>
                      ) : (
                        <form.AppField name="customerId">
                          {(field) => (
                            <field.ComboboxField
                              label="Customer"
                              source={customerApi.options}
                              placeholder="Choose a customer"
                            />
                          )}
                        </form.AppField>
                      )
                    }
                  </form.Subscribe>
                  <form.AppField name="stage">
                    {(field) => (
                      <field.SelectField
                        label="Stage"
                        options={STAGE_OPTIONS}
                        placeholder="Choose a stage"
                        required
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="expectedValue">
                    {(field) => <field.NumberField label="Expected value" decimals={2} />}
                  </form.AppField>
                  <form.AppField name="expectedCloseDate">
                    {() => <DateField label="Expected close date" />}
                  </form.AppField>
                  <form.AppField name="ownerId">
                    {(field) => (
                      <field.ComboboxField
                        label="Owner"
                        source={opportunityApi.userOptions}
                        placeholder="Choose the owner"
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="notes">
                    {(field) => <field.TextareaField label="Notes" />}
                  </form.AppField>
                </FieldGroup>
              </CardContent>
            </Card>
            <form.FormActions
              cancelTo={
                opportunity === null ? opportunityPaths.list : opportunityPaths.view(opportunity.id)
              }
            />
          </div>
        </form.Form>
      </form.AppForm>
    </div>
  );
}
