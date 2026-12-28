import { useSelector, type AnyFormApi } from '@tanstack/react-form';
import { Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { CellError } from '@/components/document/LineCells';
import { useLineField } from '@/components/document/use-line-field';
import { clearServerFieldError, errorMessages } from '@/core/forms/field-errors';
import { useFieldContext } from '@/core/forms/form-context';
import { OptionsCombobox } from '@/core/options/OptionsCombobox';
import type { OptionsSource } from '@/core/options/options';

/** What the field shows of a chosen GRN (from its record, or the number saved on the bill). */
export interface ChosenReceipt {
  readonly number: string;
  /** e.g. "09 Dec 2026, Main store"; empty while not loaded. */
  readonly details: string;
}

/**
 * The goods receipts a bill covers, as the `goodsReceiptIds` array field: a server-searched
 * dropdown adds one (the supplier's posted GRNs), each chosen GRN is a row with Remove, and the
 * server's message for a GRN (`goodsReceiptIds.1`) shows on its row. `onAdd` / `onRemove` let the
 * form add or drop that GRN's lines.
 *
 *   <form.AppField name="goodsReceiptIds" mode="array">
 *     {() => <BillReceiptsField source={…} chosen={…} onAdd={…} onRemove={…} />}
 *   </form.AppField>
 */
export function BillReceiptsField({
  source,
  chosen,
  disabled,
  onAdd,
  onRemove,
}: {
  source: OptionsSource;
  chosen: (id: string) => ChosenReceipt;
  /** No supplier yet: GRNs are listed per supplier. */
  disabled: boolean;
  onAdd: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  const field = useFieldContext<string[]>();
  const form = field.form as AnyFormApi;
  const name = field.name;
  // Read from the store, not the array field (see `DocumentLinesEditor`).
  const ids = useSelector(form.store, (state) => {
    const value = (state.values as Record<string, unknown> | undefined)?.[name];
    return Array.isArray(value) ? (value as string[]) : [];
  });
  const messages = errorMessages(field.state.meta.errors);
  const descriptionId = `${name}-description`;

  return (
    <Field data-invalid={messages.length > 0 || undefined}>
      <FieldLabel htmlFor={name}>Goods receipts</FieldLabel>
      <OptionsCombobox
        id={name}
        source={source}
        value={null}
        placeholder="Add a goods receipt"
        disabled={disabled}
        invalid={messages.length > 0}
        describedBy={descriptionId}
        onChange={(id) => {
          if (id === null || ids.includes(id)) return;
          clearServerFieldError(field);
          field.pushValue(id);
          onAdd(id);
        }}
      />
      <FieldDescription id={descriptionId}>
        {disabled
          ? 'Choose the supplier first.'
          : 'Optional. Posted receipts of this supplier; adding one fills its lines (quantity received less returned, rate from its PO).'}
      </FieldDescription>
      <FieldError errors={messages.map((message) => ({ message }))} />
      {ids.length > 0 && (
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Goods receipt</TableHead>
                <TableHead>Details</TableHead>
                <TableHead>
                  <span className="sr-only">Remove</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {ids.map((id, index) => (
                <ChosenReceiptRow
                  key={id}
                  form={form}
                  name={`${name}[${String(index)}]`}
                  receipt={chosen(id)}
                  onRemove={() => {
                    field.removeValue(index);
                    onRemove(id);
                  }}
                />
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Field>
  );
}

function ChosenReceiptRow({
  form,
  name,
  receipt,
  onRemove,
}: {
  form: AnyFormApi;
  /** `goodsReceiptIds[1]`: where the server's message for this GRN is stored. */
  name: string;
  receipt: ChosenReceipt;
  onRemove: () => void;
}) {
  const props = useLineField<string>(form, name);
  return (
    <TableRow>
      <TableCell>
        <div className="flex flex-col gap-1">
          <span>{receipt.number}</span>
          <CellError props={props} />
        </div>
      </TableCell>
      <TableCell className="text-muted-foreground">{receipt.details}</TableCell>
      <TableCell>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={`Remove ${receipt.number}`}
          onClick={onRemove}
        >
          <Trash2 />
        </Button>
      </TableCell>
    </TableRow>
  );
}
