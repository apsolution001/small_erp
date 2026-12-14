/**
 * Field and Alert messages of a refused payment save. Pure, unit-tested.
 *
 * The API names allocation lines by their position in the body (`allocations.2.amount`); the form
 * names a row by its key (`allocations.<bill id>`), so each message is moved onto the amount of
 * the row it is about (`mapPaymentErrorPath`). Messages that belong to no field (the lines settle
 * more than the payment) are shown in the Alert above the form, word for word.
 */
import { validationDetailsSchema } from '@erp/shared';
import { isApiError } from '@/core/api/api-error';
import { serverFormErrors, type ServerFormErrors } from '@/core/forms/server-errors';
import { mapPaymentErrorPath, PAYMENT_HEADER_FIELDS } from './payment-form';

export function paymentFormErrors(error: unknown, keys: readonly string[]): ServerFormErrors {
  if (!isApiError(error) || error.code !== 'validation_failed') {
    return serverFormErrors(error, { fields: PAYMENT_HEADER_FIELDS });
  }
  const details = validationDetailsSchema.safeParse(error.details);
  if (!details.success) return { fields: {}, form: error.message };
  const fields: Record<string, string> = {};
  const other: string[] = [];
  for (const entry of details.data.fields) {
    const name = mapPaymentErrorPath(entry.path, keys);
    if (name === null) other.push(entry.message);
    else fields[name] ??= entry.message;
  }
  const form = other.length > 0 ? [...new Set(other)].join(' ') : null;
  return { fields, form: form ?? (Object.keys(fields).length === 0 ? error.message : null) };
}
