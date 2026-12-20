/**
 * Server field errors inside TanStack Form. Validation runs on the backend only: the messages of
 * a `validation_failed` answer are stored under each field's `onServer` error key. A message
 * belongs to the value the server saw, so it is cleared when that field changes, and for every
 * field before the next submit (a leftover error would also block TanStack's submit).
 */
import type { AnyFieldApi, AnyFormApi } from '@tanstack/react-form';

/** The parts of a form these helpers use (any form, whatever its value types). */
export type ServerErrorForm = Pick<AnyFormApi, 'state' | 'getFieldMeta' | 'setFieldMeta'>;
/** The parts of a field these helpers use. */
export type ServerErrorField = Pick<AnyFieldApi, 'state' | 'setMeta'>;

/** Unique, non-empty messages of a field's `meta.errors`. */
export function errorMessages(errors: readonly unknown[]): string[] {
  const messages = new Set<string>();
  for (const error of errors) {
    if (typeof error === 'string') {
      if (error !== '') messages.add(error);
    } else if (typeof error === 'object' && error !== null && 'message' in error) {
      const { message } = error;
      if (typeof message === 'string' && message !== '') messages.add(message);
    }
  }
  return [...messages];
}

/** Puts each server message under its field. */
export function applyServerFieldErrors(
  form: ServerErrorForm,
  fields: Readonly<Record<string, string>>,
): void {
  for (const [name, message] of Object.entries(fields)) {
    form.setFieldMeta(name, (prev) => ({
      ...prev,
      errorMap: { ...prev.errorMap, onServer: message },
    }));
  }
}

/** Removes the server message of one field (called when its value changes). */
export function clearServerFieldError(field: ServerErrorField): void {
  if (field.state.meta.errorMap.onServer === undefined) return;
  field.setMeta((prev) => ({
    ...prev,
    errorMap: { ...prev.errorMap, onServer: undefined },
  }));
}

/**
 * Sets a field from code (a prefill, a dependent field cleared) and drops its server message: that
 * message was about the value the code just replaced.
 */
export function setFieldFromCode(
  form: Pick<AnyFormApi, 'setFieldValue' | 'getFieldMeta' | 'setFieldMeta'>,
  name: string,
  value: unknown,
): void {
  form.setFieldValue(name, value);
  if (form.getFieldMeta(name)?.errorMap.onServer === undefined) return;
  form.setFieldMeta(name, (prev) => ({
    ...prev,
    errorMap: { ...prev.errorMap, onServer: undefined },
  }));
}

/** Removes every server message, so the server judges the next submit afresh. */
export function clearServerErrors(form: ServerErrorForm): void {
  for (const name of Object.keys(form.state.fieldMeta)) {
    const meta = form.getFieldMeta(name);
    if (meta?.errorMap.onServer === undefined) continue;
    form.setFieldMeta(name, (prev) => ({
      ...prev,
      errorMap: { ...prev.errorMap, onServer: undefined },
    }));
  }
}
