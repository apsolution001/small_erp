import { FOLLOW_UP_STATUSES, FOLLOW_UP_TYPES, type FollowUp } from '@erp/shared';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldGroup } from '@/components/ui/field';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuthenticatedSession } from '@/core/auth/session-context';
import { useAppForm } from '@/core/forms/app-form';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { FormAlert } from '@/core/forms/FormAlert';
import { recordOptions } from '@/core/forms/select-options';
import { useReturnToParam } from '@/core/navigation/use-return-to';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { parseRecordId, useRecordId } from '@/core/page/record-id';
import { customerApi, customerPaths } from '@/modules/masters/customer/customer.api';
import { leadApi, leadPaths } from '../lead/lead.api';
import { userOptions } from '../lead/user-options';
import { followUpApi, followUpPaths } from './follow-up.api';
import {
  emptyFollowUpValues,
  followUpServerErrors,
  toFollowUpFormValues,
  toFollowUpRequest,
  type FollowUpFormValues,
  type FollowUpParty,
} from './follow-up-form';
import { DateTimeInputField } from './DateTimeInputField';

const TYPE_OPTIONS = recordOptions(FOLLOW_UP_TYPES);
const STATUS_OPTIONS = recordOptions(FOLLOW_UP_STATUSES);

function isParty(value: string): value is FollowUpParty {
  return value === 'lead' || value === 'customer';
}

/**
 * `/crm/activities/new`: assigned to the signed-in user; `?leadId=…` or `?customerId=…` (from a
 * lead's or customer's page) chooses the party.
 */
export function FollowUpCreatePage() {
  const session = useAuthenticatedSession();
  const [params] = useSearchParams();
  const [defaultValues] = useState(() =>
    emptyFollowUpValues({
      currentUserId: session.user.id,
      leadId: parseRecordId(params.get('leadId') ?? undefined),
      customerId: parseRecordId(params.get('customerId') ?? undefined),
    }),
  );
  // Cancel (without `?returnTo=`, which FormActions prefers): the lead or customer, else the list.
  const cancelTo =
    defaultValues.leadId !== ''
      ? leadPaths.view(defaultValues.leadId)
      : defaultValues.customerId !== ''
        ? customerPaths.view(defaultValues.customerId)
        : followUpPaths.list;
  return <FollowUpForm followUp={null} defaultValues={defaultValues} cancelTo={cancelTo} />;
}

/** `/crm/activities/:id/edit`: loads the activity, then the same form. */
export function FollowUpEditPage() {
  const id = useRecordId();
  const query = followUpApi.useRecord(id);

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={followUpPaths.list}
        backLabel="All activities"
      />
    );
  }
  // Keyed by id: the form starts from this record's values and is not reset by refetches.
  return (
    <FollowUpForm
      key={query.data.id}
      followUp={query.data}
      defaultValues={toFollowUpFormValues(query.data)}
      cancelTo={followUpPaths.view(query.data.id)}
    />
  );
}

/**
 * Create + edit form. After saving, the page it was opened from (`?returnTo=`) opens, else the
 * activity's View page.
 */
function FollowUpForm({
  followUp,
  defaultValues: initialValues,
  cancelTo,
}: {
  followUp: FollowUp | null;
  defaultValues: FollowUpFormValues;
  /** Where Cancel goes. */
  cancelTo: string;
}) {
  const navigate = useNavigate();
  const returnTo = useReturnToParam();
  const create = followUpApi.useCreate();
  const update = followUpApi.useUpdate(followUp?.id ?? '');
  const save = followUp === null ? create : update;
  // Fixed at mount: later refetches of the record never overwrite typing.
  const [defaultValues] = useState(initialValues);
  const form = useAppForm({
    defaultValues,
    onSubmit: async ({ value, formApi }) => {
      let saved: FollowUp;
      try {
        saved = await save.mutateAsync(toFollowUpRequest(value));
      } catch (error) {
        applyServerFieldErrors(formApi, followUpServerErrors(error, value.party).fields);
        return;
      }
      // Opened from another page (e.g. a lead's "Add activity"): back there, else the activity.
      await navigate(returnTo ?? followUpPaths.view(saved.id), { replace: true });
    },
  });
  // The Alert text does not depend on the party (only field placement does).
  const formError = save.isError ? followUpServerErrors(save.error, 'lead').form : null;

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <PageHeader title={followUp === null ? 'New activity' : 'Edit activity'} />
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
                  <form.AppField name="type">
                    {(field) => (
                      <field.SelectField
                        label="Type"
                        options={TYPE_OPTIONS}
                        placeholder="Choose a type"
                        required
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="party">
                    {(field) => (
                      <Field>
                        <Tabs
                          value={field.state.value}
                          onValueChange={(value) => {
                            if (isParty(value)) field.handleChange(value);
                          }}
                        >
                          <TabsList aria-label="Activity with">
                            <TabsTrigger value="lead">For a lead</TabsTrigger>
                            <TabsTrigger value="customer">For a customer</TabsTrigger>
                          </TabsList>
                        </Tabs>
                      </Field>
                    )}
                  </form.AppField>
                  <form.Subscribe selector={(state) => state.values.party}>
                    {(party) =>
                      party === 'lead' ? (
                        <form.AppField name="leadId">
                          {(field) => (
                            <field.ComboboxField
                              label="Lead"
                              source={leadApi.options}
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
                  <form.AppField name="dueDate">
                    {() => <DateTimeInputField label="Due date" type="date" required />}
                  </form.AppField>
                  <form.AppField name="dueTime">
                    {() => <DateTimeInputField label="Due time (India)" type="time" required />}
                  </form.AppField>
                  <form.AppField name="assignedToId">
                    {(field) => (
                      <field.ComboboxField
                        label="Assigned to"
                        source={userOptions}
                        placeholder="Choose who does it"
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
                <CardTitle>Result</CardTitle>
              </CardHeader>
              <CardContent>
                <FieldGroup>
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
                  <form.AppField name="outcome">
                    {(field) => <field.TextareaField label="Outcome" />}
                  </form.AppField>
                </FieldGroup>
              </CardContent>
            </Card>
            <form.FormActions cancelTo={cancelTo} />
          </div>
        </form.Form>
      </form.AppForm>
    </div>
  );
}
