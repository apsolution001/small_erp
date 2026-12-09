import type { Contact } from '@erp/shared';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Card, CardContent } from '@/components/ui/card';
import { FieldGroup } from '@/components/ui/field';
import { useAppForm } from '@/core/forms/app-form';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { customerApi } from '@/modules/masters/customer/customer.api';
import { contactApi, contactPaths, readCustomerParam } from './contact.api';
import {
  CONTACT_FORM_ERRORS,
  emptyContactValues,
  toContactFormValues,
  toContactRequest,
  type ContactFormValues,
} from './contact-form';

/** `/crm/contacts/new` (`?customerId=…` chooses the customer). */
export function ContactCreatePage() {
  const [params] = useSearchParams();
  return <ContactForm contact={null} customerId={readCustomerParam(params)} />;
}

/** `/crm/contacts/:id/edit`: loads the contact, then the same form. */
export function ContactEditPage() {
  const id = useRecordId();
  const query = contactApi.useRecord(id);

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={contactPaths.list}
        backLabel="All contacts"
      />
    );
  }
  // Keyed by id: the form starts from this record's values and is not reset by refetches.
  return <ContactForm key={query.data.id} contact={query.data} customerId={null} />;
}

/** Create + edit form. After saving, the contact's View page opens. */
function ContactForm({
  contact,
  customerId,
}: {
  contact: Contact | null;
  customerId: string | null;
}) {
  const navigate = useNavigate();
  const create = contactApi.useCreate();
  const update = contactApi.useUpdate(contact?.id ?? '');
  const save = contact === null ? create : update;
  // Fixed at mount: later refetches of the record never overwrite typing.
  const [defaultValues] = useState<ContactFormValues>(() =>
    contact === null ? emptyContactValues(customerId) : toContactFormValues(contact),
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
      await navigate(contactPaths.view(saved.id), { replace: true });
    },
  });
  const formError = save.isError ? serverFormErrors(save.error, CONTACT_FORM_ERRORS).form : null;

  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <PageHeader title={contact === null ? 'New contact' : `Edit ${contact.name}`} />
      <form.AppForm>
        <form.Form>
          <div className="flex flex-col gap-4">
            <FormAlert message={formError} />
            <Card>
              <CardContent>
                <FieldGroup>
                  <form.AppField name="customerId">
                    {(field) => (
                      <field.ComboboxField
                        label="Customer"
                        source={customerApi.options}
                        placeholder="Choose a customer"
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="name">
                    {(field) => <field.TextField label="Name" required />}
                  </form.AppField>
                  <form.AppField name="designation">
                    {(field) => <field.TextField label="Designation" />}
                  </form.AppField>
                  <form.AppField name="mobile">
                    {(field) => <field.TextField label="Mobile" type="tel" />}
                  </form.AppField>
                  <form.AppField name="email">
                    {(field) => <field.TextField label="Email" type="email" />}
                  </form.AppField>
                  <form.AppField name="isPrimary">
                    {(field) => (
                      <field.SwitchField
                        label="Primary contact"
                        description="Saving makes this the customer's only primary contact."
                      />
                    )}
                  </form.AppField>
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
