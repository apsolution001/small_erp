/**
 * Turns a failed save into what a form shows: messages under fields, or one message in an Alert
 * above the form. Validation runs on the backend only, so this mapping is the only source of
 * field errors. Pure, so it is unit-tested without a browser; used by every form.
 */
import { validationDetailsSchema, type ApiErrorCode } from '@erp/shared';
import { isApiError } from '../api/api-error';

export interface ServerFormErrors {
  /** One message per form field name, shown under that field. */
  fields: Record<string, string>;
  /** Message for the Alert above the form; `null` when every problem belongs to a field. */
  form: string | null;
}

export interface ServerFormErrorOptions {
  /**
   * The form's field names (TanStack Form names, e.g. `email`, `lines[0].qty`), or a test for
   * them when fields are dynamic (rows of a document).
   */
  fields: readonly string[] | ((name: string) => boolean);
  /** Error codes that belong to one field, e.g. `{ email_taken: 'email' }`. */
  codeToField?: Partial<Record<ApiErrorCode, string>>;
}

/** Shown when the error is not an `ApiError` (a bug in our code, not a server answer). */
export const UNEXPECTED_ERROR_MESSAGE = 'Something went wrong. Try again.';

/**
 * The API joins a field path with "." (`lines.0.qty`); TanStack Form names array items with
 * brackets (`lines[0].qty`).
 */
export function toFieldName(apiPath: string): string {
  return apiPath
    .split('.')
    .map((segment, index) => (index > 0 && /^\d+$/.test(segment) ? `[${segment}]` : segment))
    .join('.')
    .replace(/\.\[/g, '[');
}

/**
 * - `validation_failed`: each `details.fields` entry whose path is a form field goes under that
 *   field (first message wins); entries for other paths, or missing details, go to the Alert.
 * - a code listed in `codeToField` (e.g. `email_taken` → `email`): the message goes under the field.
 * - anything else (wrong password, locked, offline, server down): the message goes to the Alert.
 */
export function serverFormErrors(
  error: unknown,
  options: ServerFormErrorOptions,
): ServerFormErrors {
  if (!isApiError(error)) return { fields: {}, form: UNEXPECTED_ERROR_MESSAGE };

  const known = options.fields;
  const isField = typeof known === 'function' ? known : (name: string) => known.includes(name);

  if (error.code === 'validation_failed') {
    const details = validationDetailsSchema.safeParse(error.details);
    if (!details.success) return { fields: {}, form: error.message };

    const fields: Record<string, string> = {};
    let hasOtherPath = false;
    for (const entry of details.data.fields) {
      const name = toFieldName(entry.path);
      if (isField(name)) {
        fields[name] ??= entry.message;
      } else {
        hasOtherPath = true;
      }
    }
    const nothingMapped = Object.keys(fields).length === 0;
    return { fields, form: hasOtherPath || nothingMapped ? error.message : null };
  }

  // `error.code` also covers client-only codes (`network_error`), which are never in the map.
  const field = (options.codeToField as Partial<Record<string, string>> | undefined)?.[error.code];
  if (field !== undefined) return { fields: { [field]: error.message }, form: null };

  return { fields: {}, form: error.message };
}
