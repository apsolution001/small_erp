import { clearServerFieldError, errorMessages } from './field-errors';
import { useFieldContext } from './form-context';

/**
 * Everything a field component needs from the TanStack field it renders: value, change handler
 * (which drops the field's server error, see `field-errors.ts`), error messages and the
 * accessibility ids. The control's id is the field name (one form per page).
 */
export function useFieldProps<TValue>(hasDescription: boolean) {
  const field = useFieldContext<TValue>();
  const messages = errorMessages(field.state.meta.errors);
  const invalid = messages.length > 0;
  const descriptionId = hasDescription ? `${field.name}-description` : undefined;
  const errorId = invalid ? `${field.name}-error` : undefined;
  const describedBy = [descriptionId, errorId].filter(Boolean).join(' ') || undefined;

  return {
    id: field.name,
    name: field.name,
    value: field.state.value,
    messages,
    invalid,
    descriptionId,
    errorId,
    describedBy,
    onBlur: field.handleBlur,
    onChange: (value: TValue) => {
      clearServerFieldError(field);
      field.handleChange(value);
    },
  };
}

export type FieldProps<TValue> = ReturnType<typeof useFieldProps<TValue>>;
