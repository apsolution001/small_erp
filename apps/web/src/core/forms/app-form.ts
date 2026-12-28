/**
 * The app's form hook (TanStack Form composition), used by every form:
 *
 *   const form = useAppForm({ defaultValues, onSubmit: async ({ value, formApi }) => {
 *     try { await save.mutateAsync(value) }
 *     catch (error) { applyServerFieldErrors(formApi, serverFormErrors(error, { fields }).fields) }
 *   } });
 *   <form.AppForm><form.Form>
 *     <form.AppField name="email">{(f) => <f.TextField label="Email" type="email" … />}</form.AppField>
 *     <form.FormActions cancelTo="/masters/uoms" />
 *   </form.Form></form.AppForm>
 *
 * Field components: TextField, PasswordField (show / hide button), TextareaField, NumberField, DateField (`YYYY-MM-DD`), SelectField
 * (small fixed lists from the backend constants), ComboboxField (server-searched master
 * reference), SwitchField (switch or checkbox). Form components: Form, SubmitButton, FormActions (Save + Cancel).
 *
 * A long form is split into parts with `withForm` (typed by the form's default values), e.g. the
 * item form's cards (`modules/masters/item/components/ItemFormCards.tsx`).
 *
 * No client-side validators: validation runs on the backend only, and its `validation_failed`
 * answer is mapped onto the fields (`server-errors.ts`, `field-errors.ts`).
 */
import { createFormHook } from '@tanstack/react-form';
import { ComboboxField } from './ComboboxField';
import { DateField } from './DateField';
import { fieldContext, formContext } from './form-context';
import { FormActions } from './FormActions';
import { FormElement } from './FormElement';
import { NumberField } from './NumberField';
import { PasswordField } from './PasswordField';
import { SelectField } from './SelectField';
import { SubmitButton } from './SubmitButton';
import { SwitchField } from './SwitchField';
import { TextareaField } from './TextareaField';
import { TextField } from './TextField';

export const { useAppForm, withForm } = createFormHook({
  fieldContext,
  formContext,
  fieldComponents: {
    TextField,
    PasswordField,
    TextareaField,
    NumberField,
    DateField,
    SelectField,
    ComboboxField,
    SwitchField,
  },
  formComponents: { Form: FormElement, SubmitButton, FormActions },
});
