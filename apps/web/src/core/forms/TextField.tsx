import type { HTMLInputAutoCompleteAttribute, ReactNode } from 'react';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { clearServerFieldError, errorMessages } from './field-errors';
import { useFieldContext } from './form-context';

interface TextFieldProps {
  label: string;
  type: 'text' | 'email' | 'password' | 'tel';
  autoComplete: HTMLInputAutoCompleteAttribute;
  /** Native browser hint only; the backend decides what is valid. */
  required?: boolean;
  description?: ReactNode;
}

/**
 * Label + input + description + server error for one text field. The input id is the field name
 * (one form per page); the label points at it and the input names its description and error with
 * `aria-describedby`.
 */
export function TextField({ label, type, autoComplete, required, description }: TextFieldProps) {
  const field = useFieldContext<string | null | undefined>();
  const messages = errorMessages(field.state.meta.errors);
  const invalid = messages.length > 0;
  const descriptionId = description === undefined ? undefined : `${field.name}-description`;
  const errorId = invalid ? `${field.name}-error` : undefined;
  const describedBy = [descriptionId, errorId].filter(Boolean).join(' ') || undefined;

  return (
    <Field data-invalid={invalid || undefined}>
      <FieldLabel htmlFor={field.name}>{label}</FieldLabel>
      <Input
        id={field.name}
        name={field.name}
        type={type}
        autoComplete={autoComplete}
        required={required}
        value={field.state.value ?? ''}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        onBlur={field.handleBlur}
        onChange={(event) => {
          clearServerFieldError(field);
          field.handleChange(event.target.value);
        }}
      />
      {description !== undefined && (
        <FieldDescription id={descriptionId}>{description}</FieldDescription>
      )}
      <FieldError id={errorId} errors={messages.map((message) => ({ message }))} />
    </Field>
  );
}
