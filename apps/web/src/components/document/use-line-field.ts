import { useField, type AnyFormApi } from '@tanstack/react-form';
import { clearServerFieldError, errorMessages } from '@/core/forms/field-errors';

/**
 * One cell of a document line (`lines[2].qty`) bound to the form: like `useFieldProps` of the
 * labelled fields, for a table cell. The control's id is the field name (one form per page), which
 * is also how the editor moves focus between rows. Changing the value drops the cell's server error.
 */
export function useLineField<TValue>(form: AnyFormApi, name: string) {
  const field = useField({ form, name });
  const messages = errorMessages(field.state.meta.errors);
  const invalid = messages.length > 0;
  return {
    id: name,
    name,
    value: field.state.value as TValue,
    messages,
    invalid,
    errorId: invalid ? `${name}-error` : undefined,
    onBlur: field.handleBlur,
    onChange: (value: TValue) => {
      clearServerFieldError(field);
      field.handleChange(value);
    },
  };
}

export type LineFieldProps<TValue> = ReturnType<typeof useLineField<TValue>>;
