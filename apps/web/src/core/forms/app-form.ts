/**
 * The app's form hook (TanStack Form composition), used by every form:
 *
 *   const form = useAppForm({ defaultValues, onSubmit: async ({ value, formApi }) => {
 *     try { await save.mutateAsync(value) }
 *     catch (error) { applyServerFieldErrors(formApi, serverFormErrors(error, { fields }).fields) }
 *   } });
 *   <form.AppForm><form.Form>
 *     <form.AppField name="email">{(f) => <f.TextField label="Email" type="email" … />}</form.AppField>
 *     <form.SubmitButton label="Save" pendingLabel="Saving…" />
 *   </form.Form></form.AppForm>
 *
 * No client-side validators: validation runs on the backend only, and its `validation_failed`
 * answer is mapped onto the fields (`server-errors.ts`, `field-errors.ts`).
 */
import { createFormHook } from '@tanstack/react-form';
import { fieldContext, formContext } from './form-context';
import { FormElement } from './FormElement';
import { SubmitButton } from './SubmitButton';
import { TextField } from './TextField';

export const { useAppForm } = createFormHook({
  fieldContext,
  formContext,
  fieldComponents: { TextField },
  formComponents: { Form: FormElement, SubmitButton },
});
