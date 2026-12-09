/**
 * Submits a TanStack Form. The form has no client-side validators (backend-only validation), but
 * the server errors of the last attempt are stored as field errors, and TanStack refuses to submit
 * an invalid form, so they are cleared first: the server judges the new values.
 */
import type { AnyFormApi } from '@tanstack/react-form';
import { clearServerErrors, type ServerErrorForm } from './field-errors';

/** The parts of a form `submitForm` uses. */
export type SubmittableForm = ServerErrorForm & Pick<AnyFormApi, 'handleSubmit'>;

export async function submitForm(form: SubmittableForm): Promise<void> {
  if (form.state.isSubmitting) return;
  clearServerErrors(form);
  await form.handleSubmit();
}
