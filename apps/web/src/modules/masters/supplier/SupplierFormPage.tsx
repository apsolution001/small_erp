import { INDIAN_STATES, type SupplierDetail } from '@erp/shared';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import {
  isContactPersonsErrorField,
  toContactPersonValues,
  toPartyContactPersonsRequest,
  type ContactPersonValues,
} from '@/components/contact-persons/contact-persons-form';
import { ContactPersonsEditor } from '@/components/contact-persons/ContactPersonsEditor';
import type { DuplicateExclude } from '@/components/duplicate-warning/contact-duplicates.api';
import { DuplicateCheckedTextField } from '@/components/duplicate-warning/DuplicateCheckedTextField';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { FieldGroup } from '@/components/ui/field';
import { useAppForm } from '@/core/forms/app-form';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { FormAlert } from '@/core/forms/FormAlert';
import { recordOptions } from '@/core/forms/select-options';
import { serverFormErrors, type ServerFormErrorOptions } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { paymentTermApi } from '../payment-term/payment-term.api';
import { supplierApi, supplierPaths, type SupplierRequest } from './supplier.api';

/**
 * Form values: the text the user typed (the backend trims, upper-cases and validates). The address
 * is nested like the API body, so a server error on `address.stateCode` lands on that field (and
 * one on `contactPersons.2.name` on that person's cell). `paymentTermId` is `''` when none is
 * chosen.
 */
interface SupplierFormValues {
  code: string;
  name: string;
  /** The supplier's people (optional: a new supplier starts with none). */
  contactPersons: ContactPersonValues[];
  mobile: string;
  email: string;
  gstin: string;
  address: { address: string; city: string; stateCode: string; pincode: string };
  paymentTermId: string;
  /** TDS % as typed (`''` → 0). */
  tdsPct: string;
  /** As typed; `''` → no opening balance. */
  openingBalance: string;
  openingBalanceDate: string;
}

const SUPPLIER_FIELDS: readonly string[] = [
  'code',
  'name',
  'mobile',
  'email',
  'gstin',
  'address.address',
  'address.city',
  'address.stateCode',
  'address.pincode',
  'paymentTermId',
  'tdsPct',
  'openingBalance',
  'openingBalanceDate',
];

const ERRORS: ServerFormErrorOptions = {
  fields: (name) =>
    SUPPLIER_FIELDS.includes(name) || isContactPersonsErrorField(name, { withPrimary: true }),
};

/** States / union territories from the backend's fixed list, e.g. "27 — Maharashtra". */
const STATE_OPTIONS = recordOptions(INDIAN_STATES, { withKey: true });

function emptyValues(code: string): SupplierFormValues {
  return {
    code,
    name: '',
    contactPersons: [],
    mobile: '',
    email: '',
    gstin: '',
    address: { address: '', city: '', stateCode: '', pincode: '' },
    paymentTermId: '',
    tdsPct: '',
    openingBalance: '',
    openingBalanceDate: '',
  };
}

function toFormValues(supplier: SupplierDetail): SupplierFormValues {
  return {
    code: supplier.code,
    name: supplier.name,
    contactPersons: supplier.contactPersons.map(toContactPersonValues),
    mobile: supplier.mobile ?? '',
    email: supplier.email ?? '',
    gstin: supplier.gstin ?? '',
    address: {
      address: supplier.address.address ?? '',
      city: supplier.address.city ?? '',
      stateCode: supplier.address.stateCode,
      pincode: supplier.address.pincode ?? '',
    },
    paymentTermId: supplier.paymentTerm?.id ?? '',
    tdsPct: supplier.tdsPct,
    openingBalance: supplier.openingBalance,
    openingBalanceDate: supplier.openingBalanceDate ?? '',
  };
}

/**
 * The body of a save. The payment term is optional: none chosen is sent as `null`. An empty TDS %
 * is sent as 0; an empty opening balance and date as `''` (the API reads them as none).
 */
function toRequest(values: SupplierFormValues): SupplierRequest {
  return {
    ...values,
    contactPersons: toPartyContactPersonsRequest(values.contactPersons),
    paymentTermId: values.paymentTermId === '' ? null : values.paymentTermId,
    tdsPct: values.tdsPct.trim() === '' ? '0' : values.tdsPct,
  };
}

/**
 * `/masters/suppliers/new`: the code is prefilled with the suggested next code (editable). If the
 * suggestion cannot be loaded the form still opens with an empty code, so the user can type one.
 */
export function SupplierCreatePage() {
  const nextCode = supplierApi.useNextCode();

  if (nextCode.isPending) {
    return (
      <PageQueryState query={nextCode} backTo={supplierPaths.list} backLabel="All suppliers" />
    );
  }
  return <SupplierForm supplier={null} suggestedCode={nextCode.data?.code ?? ''} />;
}

/** `/masters/suppliers/:id/edit`: loads the supplier, then the same form. */
export function SupplierEditPage() {
  const id = useRecordId();
  const query = supplierApi.useRecord(id);

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={supplierPaths.list}
        backLabel="All suppliers"
      />
    );
  }
  // Keyed by id: the form starts from this record's values and is not reset by refetches.
  return <SupplierForm key={query.data.id} supplier={query.data} suggestedCode="" />;
}

/** Create + edit form, one Card per section. After saving, the supplier's View page opens. */
function SupplierForm({
  supplier,
  suggestedCode,
}: {
  supplier: SupplierDetail | null;
  suggestedCode: string;
}) {
  const navigate = useNavigate();
  const create = supplierApi.useCreate();
  const update = supplierApi.useUpdate(supplier?.id ?? '');
  const save = supplier === null ? create : update;
  // Fixed at mount: later refetches of the record never overwrite typing (or added people).
  const [defaultValues] = useState<SupplierFormValues>(() =>
    supplier === null ? emptyValues(suggestedCode) : toFormValues(supplier),
  );
  const form = useAppForm({
    defaultValues,
    onSubmit: async ({ value, formApi }) => {
      let saved: SupplierDetail;
      try {
        saved = await save.mutateAsync(toRequest(value));
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, ERRORS).fields);
        return;
      }
      await navigate(supplierPaths.view(saved.id), { replace: true });
    },
  });
  const formError = save.isError ? serverFormErrors(save.error, ERRORS).form : null;
  // The duplicate mobile / email hints never name this supplier or its own people.
  const duplicateExclude: DuplicateExclude | null =
    supplier === null ? null : { type: 'SUPPLIER', id: supplier.id };

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <PageHeader title={supplier === null ? 'New supplier' : `Edit ${supplier.code}`} />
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
                  <form.AppField name="code">
                    {(field) => (
                      <field.TextField
                        label="Code"
                        required
                        description="Suggested automatically; you may change it."
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="name">
                    {(field) => <field.TextField label="Name" required />}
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
                  <form.AppField name="gstin">
                    {(field) => <field.TextField label="GSTIN" />}
                  </form.AppField>
                </FieldGroup>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Contact persons</CardTitle>
                <CardDescription>
                  The people you deal with at this supplier. Turn on Primary for the main one.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form.AppField name="contactPersons" mode="array">
                  {() => <ContactPersonsEditor withPrimary duplicateExclude={duplicateExclude} />}
                </form.AppField>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Address</CardTitle>
              </CardHeader>
              <CardContent>
                <FieldGroup>
                  <form.AppField name="address.address">
                    {(field) => <field.TextareaField label="Address" />}
                  </form.AppField>
                  <form.AppField name="address.city">
                    {(field) => <field.TextField label="City" />}
                  </form.AppField>
                  <form.AppField name="address.stateCode">
                    {(field) => (
                      <field.SelectField
                        label="State"
                        options={STATE_OPTIONS}
                        placeholder="Choose a state"
                        required
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="address.pincode">
                    {(field) => <field.TextField label="Pincode" />}
                  </form.AppField>
                </FieldGroup>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Payment term</CardTitle>
              </CardHeader>
              <CardContent>
                <FieldGroup>
                  <form.AppField name="paymentTermId">
                    {(field) => (
                      <field.ComboboxField
                        label="Payment term"
                        source={paymentTermApi.options}
                        placeholder="Choose a payment term"
                        clearable
                      />
                    )}
                  </form.AppField>
                </FieldGroup>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Accounts</CardTitle>
              </CardHeader>
              <CardContent>
                <FieldGroup>
                  <form.AppField name="tdsPct">
                    {(field) => (
                      <field.NumberField
                        label="TDS %"
                        description="Deducted when paying this supplier, on the bills' taxable value. 0 = no TDS."
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="openingBalance">
                    {(field) => (
                      <field.NumberField
                        label="Opening balance"
                        description="What you owed this supplier when you started using the app. Leave empty for none."
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="openingBalanceDate">
                    {(field) => (
                      <field.DateField
                        label="Opening balance date"
                        description="Needed when there is an opening balance."
                      />
                    )}
                  </form.AppField>
                </FieldGroup>
              </CardContent>
            </Card>
            <form.FormActions
              cancelTo={supplier === null ? supplierPaths.list : supplierPaths.view(supplier.id)}
            />
          </div>
        </form.Form>
      </form.AppForm>
    </div>
  );
}
