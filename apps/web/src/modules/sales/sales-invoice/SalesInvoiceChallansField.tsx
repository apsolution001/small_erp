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

/** What the field shows of a chosen challan (from its billable lines, or the number saved on the invoice). */
export interface ChosenChallan {
  readonly number: string;
  /** e.g. "09 Dec 2026"; empty while not loaded. */
  readonly details: string;
}

/**
 * The delivery challans an invoice covers, as the `deliveryChallanIds` array field (at least one
 * is required): a server-searched dropdown adds one (the customer's posted challans with something
 * left to invoice), each chosen challan is a row with Remove, and the server's message for a
 * challan (`deliveryChallanIds.1`) shows on its row. `onAdd` / `onRemove` let the form add or drop
 * that challan's lines.
 *
 *   <form.AppField name="deliveryChallanIds" mode="array">
 *     {() => <SalesInvoiceChallansField source={…} chosen={…} onAdd={…} onRemove={…} />}
 *   </form.AppField>
 */
export function SalesInvoiceChallansField({
  source,
  chosen,
  disabled,
  onAdd,
  onRemove,
}: {
  source: OptionsSource;
  chosen: (id: string) => ChosenChallan;
  /** No customer yet: challans are listed per customer. */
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
      <FieldLabel htmlFor={name}>Delivery challans</FieldLabel>
      <OptionsCombobox
        id={name}
        source={source}
        value={null}
        placeholder="Add a delivery challan"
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
          ? 'Choose the customer first.'
          : 'Posted challans of this customer with goods still to invoice; adding one fills its lines (quantity left to invoice, rate from its sales order or the item).'}
      </FieldDescription>
      <FieldError errors={messages.map((message) => ({ message }))} />
      {ids.length > 0 && (
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Delivery challan</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>
                  <span className="sr-only">Remove</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {ids.map((id, index) => (
                <ChosenChallanRow
                  key={id}
                  form={form}
                  name={`${name}[${String(index)}]`}
                  challan={chosen(id)}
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

function ChosenChallanRow({
  form,
  name,
  challan,
  onRemove,
}: {
  form: AnyFormApi;
  /** `deliveryChallanIds[1]`: where the server's message for this challan is stored. */
  name: string;
  challan: ChosenChallan;
  onRemove: () => void;
}) {
  const props = useLineField<string>(form, name);
  return (
    <TableRow>
      <TableCell>
        <div className="flex flex-col gap-1">
          <span>{challan.number}</span>
          <CellError props={props} />
        </div>
      </TableCell>
      <TableCell className="text-muted-foreground">{challan.details}</TableCell>
      <TableCell>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={`Remove ${challan.number}`}
          onClick={onRemove}
        >
          <Trash2 />
        </Button>
      </TableCell>
    </TableRow>
  );
}
