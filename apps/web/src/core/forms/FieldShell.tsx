import type { ReactNode } from 'react';
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
} from '@/components/ui/field';

/**
 * Label + control + description + server error: the frame every field component shares
 * (shadcn Field). `horizontal` puts a switch or checkbox before its label.
 */
export function FieldShell({
  props,
  label,
  description,
  orientation = 'vertical',
  children,
}: {
  props: {
    id: string;
    invalid: boolean;
    messages: string[];
    descriptionId: string | undefined;
    errorId: string | undefined;
  };
  label: string;
  description?: ReactNode;
  orientation?: 'vertical' | 'horizontal';
  children: ReactNode;
}) {
  const descriptionNode = description !== undefined && (
    <FieldDescription id={props.descriptionId}>{description}</FieldDescription>
  );
  const errorNode = (
    <FieldError id={props.errorId} errors={props.messages.map((message) => ({ message }))} />
  );

  if (orientation === 'horizontal') {
    return (
      <Field orientation="horizontal" data-invalid={props.invalid || undefined}>
        {children}
        <FieldContent>
          <FieldLabel htmlFor={props.id}>{label}</FieldLabel>
          {descriptionNode}
          {errorNode}
        </FieldContent>
      </Field>
    );
  }

  return (
    <Field data-invalid={props.invalid || undefined}>
      <FieldLabel htmlFor={props.id}>{label}</FieldLabel>
      {children}
      {descriptionNode}
      {errorNode}
    </Field>
  );
}
