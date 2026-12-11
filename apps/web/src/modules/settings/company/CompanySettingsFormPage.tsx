import {
  DOCUMENT_TYPES,
  documentTypeSchema,
  INDIAN_STATES,
  type CompanySettings,
} from '@erp/shared';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { FieldGroup } from '@/components/ui/field';
import { Table, TableBody, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAppForm } from '@/core/forms/app-form';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { FormAlert } from '@/core/forms/FormAlert';
import { recordOptions } from '@/core/forms/select-options';
import { serverFormErrors } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { companySettingsPaths, useCompanySettings, useUpdateCompanySettings } from './company.api';
import { COMPANY_FORM_ERRORS, prefixField, toCompanyFormValues } from './company-form';
import { DocumentPrefixRow } from './DocumentPrefixRow';

const STATE_OPTIONS = recordOptions(INDIAN_STATES, { withKey: true });

/** `/settings/company/edit`: loads the settings, then the form. */
export function CompanySettingsEditPage() {
  const query = useCompanySettings();

  if (query.data === undefined) {
    return (
      <PageQueryState
        query={query}
        backTo={companySettingsPaths.view}
        backLabel="Company settings"
      />
    );
  }
  // Keyed by id: the form starts from the loaded values and is not reset by refetches.
  return <CompanySettingsForm key={query.data.id} company={query.data} />;
}

/**
 * The whole settings record is saved at once (the API takes the full input, all 15 prefixes
 * included). After saving, the settings View page opens.
 */
function CompanySettingsForm({ company }: { company: CompanySettings }) {
  const navigate = useNavigate();
  const save = useUpdateCompanySettings();
  // The example numbers use the month the form was opened in.
  const [today] = useState(() => new Date());
  const form = useAppForm({
    defaultValues: toCompanyFormValues(company),
    onSubmit: async ({ value, formApi }) => {
      try {
        await save.mutateAsync(value);
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, COMPANY_FORM_ERRORS).fields);
        return;
      }
      await navigate(companySettingsPaths.view, { replace: true });
    },
  });
  const formError = save.isError ? serverFormErrors(save.error, COMPANY_FORM_ERRORS).form : null;

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <PageHeader title="Edit company settings" description={company.name} />
      <form.AppForm>
        <form.Form>
          <FieldGroup>
            <FormAlert message={formError} />
            <Card>
              <CardHeader>
                <CardTitle>Company</CardTitle>
              </CardHeader>
              <CardContent>
                <FieldGroup>
                  <form.AppField name="name">
                    {(field) => <field.TextField label="Name" required />}
                  </form.AppField>
                  <form.AppField name="gstin">
                    {(field) => <field.TextField label="GSTIN" />}
                  </form.AppField>
                  <form.AppField name="pan">
                    {(field) => <field.TextField label="PAN" />}
                  </form.AppField>
                  <form.AppField name="tan">
                    {(field) => (
                      <field.TextField
                        label="TAN"
                        description="For TDS deducted on supplier payments (like ABCD12345E)."
                      />
                    )}
                  </form.AppField>
                </FieldGroup>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Address</CardTitle>
              </CardHeader>
              <CardContent>
                <FieldGroup>
                  <form.AppField name="address">
                    {(field) => <field.TextareaField label="Address" />}
                  </form.AppField>
                  <form.AppField name="city">
                    {(field) => <field.TextField label="City" />}
                  </form.AppField>
                  <form.AppField name="stateCode">
                    {(field) => (
                      <field.SelectField
                        label="State"
                        options={STATE_OPTIONS}
                        placeholder="Choose a state"
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="pincode">
                    {(field) => <field.TextField label="Pincode" />}
                  </form.AppField>
                </FieldGroup>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Contact</CardTitle>
              </CardHeader>
              <CardContent>
                <FieldGroup>
                  <form.AppField name="phone">
                    {(field) => <field.TextField label="Phone" type="tel" />}
                  </form.AppField>
                  <form.AppField name="email">
                    {(field) => <field.TextField label="Email" type="email" />}
                  </form.AppField>
                </FieldGroup>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Document numbers</CardTitle>
                <CardDescription>
                  Numbers look like PPP-MMYY-0000: the document type&apos;s 3-letter prefix, the
                  month and year of the document date, and a series that starts again every month. A
                  changed prefix applies to new documents only.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Document</TableHead>
                      <TableHead>Prefix</TableHead>
                      <TableHead>Example</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {documentTypeSchema.options.map((type) => (
                      <form.AppField key={type} name={prefixField(type)}>
                        {() => (
                          <DocumentPrefixRow label={DOCUMENT_TYPES[type].label} today={today} />
                        )}
                      </form.AppField>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
            <form.FormActions cancelTo={companySettingsPaths.view} />
          </FieldGroup>
        </form.Form>
      </form.AppForm>
    </div>
  );
}
