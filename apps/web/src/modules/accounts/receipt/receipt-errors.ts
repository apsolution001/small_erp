/**
 * Field and Alert messages of a refused receipt save. Pure, unit-tested (mirrors
 * `payment-errors.ts`): allocation line errors move onto the amount of the row they are about;
 * messages that belong to no field are shown in the Alert above the form, word for word.
 */
import { validationDetailsSchema } from '@erp/shared';
import { isApiError } from '@/core/api/api-error';
import { serverFormErrors, type ServerFormErrors } from '@/core/forms/server-errors';
import { mapReceiptErrorPath, RECEIPT_HEADER_FIELDS } from './receipt-form';

export function receiptFormErrors(error: unknown, keys: readonly string[]): ServerFormErrors {
  if (!isApiError(error) || error.code !== 'validation_failed') {
    return serverFormErrors(error, { fields: RECEIPT_HEADER_FIELDS });
  }
  const details = validationDetailsSchema.safeParse(error.details);
  if (!details.success) return { fields: {}, form: error.message };
  const fields: Record<string, string> = {};
  const other: string[] = [];
  for (const entry of details.data.fields) {
    const name = mapReceiptErrorPath(entry.path, keys);
    if (name === null) other.push(entry.message);
    else fields[name] ??= entry.message;
  }
  const form = other.length > 0 ? [...new Set(other)].join(' ') : null;
  return { fields, form: form ?? (Object.keys(fields).length === 0 ? error.message : null) };
}
