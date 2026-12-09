import { Field, FieldError } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { TableCell, TableRow } from '@/components/ui/table';
import { useFieldProps } from '@/core/forms/use-field-props';
import { exampleDocumentNumber } from './document-number-example';

/**
 * One row of the form's "Document numbers" table: the document type, its prefix input (a form field
 * named `documentPrefixes.<type>`, rendered inside `form.AppField`) with the server's message for
 * that row, and the live example number. The label sits in its own cell, so the shared
 * `TextField` (label above input) is not used here.
 */
export function DocumentPrefixRow({ label, today }: { label: string; today: Date }) {
  const props = useFieldProps<string>(false);

  return (
    <TableRow>
      <TableCell>
        <Label htmlFor={props.id}>{label}</Label>
      </TableCell>
      <TableCell>
        <Field data-invalid={props.invalid || undefined}>
          <Input
            id={props.id}
            name={props.name}
            autoComplete="off"
            autoCapitalize="characters"
            required
            value={props.value}
            aria-invalid={props.invalid || undefined}
            aria-describedby={props.describedBy}
            onBlur={props.onBlur}
            onChange={(event) => {
              props.onChange(event.target.value);
            }}
          />
          <FieldError id={props.errorId} errors={props.messages.map((message) => ({ message }))} />
        </Field>
      </TableCell>
      <TableCell className="font-mono">{exampleDocumentNumber(props.value, today)}</TableCell>
    </TableRow>
  );
}
