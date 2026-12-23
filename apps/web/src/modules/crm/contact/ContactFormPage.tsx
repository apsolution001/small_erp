import type { Contact } from '@erp/shared';
import { useSelector } from '@tanstack/react-form';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { DuplicateCheckedTextField } from '@/components/duplicate-warning/DuplicateCheckedTextField';
import { Card, CardContent } from '@/components/ui/card';
import { FieldGroup } from '@/components/ui/field';
import { useAppForm } from '@/core/forms/app-form';
import { applyServerFieldErrors, setFieldFromCode } from '@/core/forms/field-errors';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { useReturnToParam } from '@/core/navigation/use-return-to';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { contactApi, contactPaths, readOwnerParams, type ContactOwnerFilter } from './contact.api';
import {
  CONTACT_FORM_ERRORS,
  contactDuplicateExclude,
  emptyContactValues,
  toContactFormValues,
  toContactRequest,
  type ContactFormValues,
} from './contact-form';
import {
  CONTACT_OWNER_KINDS,
  isContactOwnerType,
  OWNER_TYPE_OPTIONS,
  ownerTypeLabel,
} from './contact-owners';

const NO_OWNER: ContactOwnerFilter = { ownerType: null, ownerId: null };

/** `/masters/contact-persons/new` (`?ownerType=CUSTOMER&ownerId=…` chooses the owner). */
export function ContactCreatePage() {
  const [params] = useSearchParams();
  return <ContactForm contact={null} owner={readOwnerParams(params)} />;
}

/** `/masters/contact-persons/:id/edit`: loads the contact person, then the same form. */
export function ContactEditPage() {
  const id = useRecordId();
  const query = contactApi.useRecord(id);

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={contactPaths.list}
        backLabel="All contact persons"
      />
    );
  }
  // Keyed by id: the form starts from this record's values and is not reset by refetches.
  return <ContactForm key={query.data.id} contact={query.data} owner={NO_OWNER} />;
}

/**
 * Create + edit form. "Belongs to" picks the owner type, then the owner from that type's dropdown
 * (another type clears the owner). Only a customer's or supplier's person can be primary. After
 * saving, the page it was opened from (`?returnTo=`) or else the person's View page opens.
 */
function ContactForm({ contact, owner }: { contact: Contact | null; owner: ContactOwnerFilter }) {
  const navigate = useNavigate();
  const returnTo = useReturnToParam();
  const create = contactApi.useCreate();
  const update = contactApi.useUpdate(contact?.id ?? '');
  const save = contact === null ? create : update;
  // Fixed at mount: later refetches of the record never overwrite typing.
  const [defaultValues] = useState<ContactFormValues>(() =>
    contact === null ? emptyContactValues(owner) : toContactFormValues(contact),
  );
  const form = useAppForm({
    defaultValues,
    onSubmit: async ({ value, formApi }) => {
      let saved: Contact;
      try {
        saved = await save.mutateAsync(toContactRequest(value));
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, CONTACT_FORM_ERRORS).fields);
        return;
      }
      // Opened from another page (e.g. a lead's "Add contact person"): back there, else the person.
      await navigate(returnTo ?? contactPaths.view(saved.id), { replace: true });
    },
  });
  const formError = save.isError ? serverFormErrors(save.error, CONTACT_FORM_ERRORS).form : null;
  const ownerType = useSelector(form.store, (state) => state.values.ownerType);
  const ownerId = useSelector(form.store, (state) => state.values.ownerId);
  const duplicateExclude = contactDuplicateExclude(contact, { ownerType, ownerId });

  /** Another owner type: the chosen owner (of the old type) no longer applies; a lead has no primary. */
  const onOwnerTypeChange = (ownerType: string) => {
    setFieldFromCode(form, 'ownerId', '');
    if (ownerType === 'LEAD') setFieldFromCode(form, 'isPrimary', false);
  };

  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <PageHeader title={contact === null ? 'New contact person' : `Edit ${contact.name}`} />
      <form.AppForm>
        <form.Form>
          <div className="flex flex-col gap-4">
            <FormAlert message={formError} />
            <Card>
              <CardContent>
                <FieldGroup>
                  <form.AppField
                    name="ownerType"
                    listeners={{
                      onChange: ({ value }) => {
                        onOwnerTypeChange(value);
                      },
                    }}
                  >
                    {(field) => (
                      <field.SelectField
                        label="Belongs to"
                        options={OWNER_TYPE_OPTIONS}
                        placeholder="Customer, supplier or lead"
                        required
                      />
                    )}
                  </form.AppField>
                  <form.Subscribe selector={(state) => state.values.ownerType}>
                    {(ownerType) =>
                      isContactOwnerType(ownerType) && (
                        // Keyed by type: the dropdown starts afresh on the new type's records.
                        <form.AppField key={ownerType} name="ownerId">
                          {(field) => (
                            <field.ComboboxField
                              label={ownerTypeLabel(ownerType)}
                              source={CONTACT_OWNER_KINDS[ownerType].source}
                              placeholder={CONTACT_OWNER_KINDS[ownerType].placeholder}
                            />
                          )}
                        </form.AppField>
                      )
                    }
                  </form.Subscribe>
                  <form.AppField name="name">
                    {(field) => <field.TextField label="Name" required />}
                  </form.AppField>
                  <form.AppField name="designation">
                    {(field) => <field.TextField label="Designation" />}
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
                  <form.Subscribe selector={(state) => state.values.ownerType}>
                    {(ownerType) =>
                      ownerType !== 'LEAD' && (
                        <form.AppField name="isPrimary">
                          {(field) => (
                            <field.SwitchField
                              label="Primary contact person"
                              description="Saving makes this the only primary contact person of its customer or supplier."
                            />
                          )}
                        </form.AppField>
                      )
                    }
                  </form.Subscribe>
                </FieldGroup>
              </CardContent>
            </Card>
            <form.FormActions
              cancelTo={contact === null ? contactPaths.list : contactPaths.view(contact.id)}
            />
          </div>
        </form.Form>
      </form.AppForm>
    </div>
  );
}
