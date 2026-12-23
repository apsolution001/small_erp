import { MAX_CONTACT_PERSONS } from '@erp/shared';
import { useSelector, type AnyFormApi } from '@tanstack/react-form';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FieldError } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useLineField } from '@/components/document/use-line-field';
import type {
  DuplicateExclude,
  DuplicateField,
} from '@/components/duplicate-warning/contact-duplicates.api';
import { DuplicateWarning } from '@/components/duplicate-warning/DuplicateWarning';
import { useDuplicateCheck } from '@/components/duplicate-warning/use-duplicate-check';
import { clearServerFieldError, errorMessages, setFieldFromCode } from '@/core/forms/field-errors';
import { useFieldContext } from '@/core/forms/form-context';
import { emptyContactPerson, type ContactPersonValues } from './contact-persons-form';

export interface ContactPersonsEditorProps {
  /** Customer / supplier: show the Primary switch (one person at most). Lead: no primary. */
  readonly withPrimary: boolean;
  /**
   * The saved owner (customer / supplier / lead) this form edits, `null` for a new one. Every
   * line's duplicate mobile / email hint excludes it, and with it all of its own people: the
   * owner's own number, or a colleague's at the same owner, is not a duplicate.
   */
  readonly duplicateExclude: DuplicateExclude | null;
}

/** Focus a cell once it is on the screen (the id of a cell is its field name). */
function focusLater(id: string): void {
  requestAnimationFrame(() => {
    document.getElementById(id)?.focus();
  });
}

/**
 * The contact persons of a customer, supplier or lead inside its TanStack Form, as a table: name,
 * designation, mobile, email, (primary) and remove, with "Add contact person". Optional: a new
 * owner starts with no rows. Turning one person's Primary on turns the others off. Server messages
 * show under their cell (`contactPersons.2.name` → line 3's name, see
 * `isContactPersonsErrorField`); a message for the whole list shows under the table. A mobile or
 * email another record already uses shows a non-blocking hint under its cell. Render it as the
 * top-level `contactPersons` array field:
 *
 *   <form.AppField name="contactPersons" mode="array">
 *     {() => <ContactPersonsEditor withPrimary duplicateExclude={owner} />}
 *   </form.AppField>
 */
export function ContactPersonsEditor({ withPrimary, duplicateExclude }: ContactPersonsEditorProps) {
  const lines = useFieldContext<ContactPersonValues[]>();
  const form = lines.form as AnyFormApi;
  const arrayName = lines.name;
  // Read from the store, not the array field: `setFieldValue` of the whole array does not re-render
  // an array-mode field (only push / remove … do).
  const count = useSelector(form.store, (state) => {
    const value = (state.values as Record<string, unknown> | undefined)?.[arrayName];
    return Array.isArray(value) ? value.length : 0;
  });
  const listMessages = errorMessages(lines.state.meta.errors);
  const canAdd = count < MAX_CONTACT_PERSONS;

  const addPerson = () => {
    if (!canAdd) return;
    clearServerFieldError(lines);
    lines.pushValue(emptyContactPerson());
    focusLater(`${arrayName}[${String(count)}].name`);
  };

  /** Only one primary: switching one on switches every other line off. */
  const makeOnlyPrimary = (index: number) => {
    for (let other = 0; other < count; other += 1) {
      const name = `${arrayName}[${String(other)}].isPrimary`;
      if (other !== index && form.getFieldValue(name) === true) setFieldFromCode(form, name, false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="overflow-x-auto rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>#</TableHead>
              <TableHead className="min-w-48">Name</TableHead>
              <TableHead className="min-w-40">Designation</TableHead>
              <TableHead className="min-w-36">Mobile</TableHead>
              <TableHead className="min-w-48">Email</TableHead>
              {withPrimary && <TableHead>Primary</TableHead>}
              <TableHead>
                <span className="sr-only">Remove</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {count === 0 ? (
              <TableRow>
                <TableCell colSpan={99} className="text-muted-foreground">
                  No contact persons yet.
                </TableCell>
              </TableRow>
            ) : (
              Array.from({ length: count }, (_, index) => (
                <ContactPersonRow
                  // Rows are positions in the array: the values live in the form, not the row.
                  key={index}
                  form={form}
                  base={`${arrayName}[${String(index)}]`}
                  index={index}
                  withPrimary={withPrimary}
                  duplicateExclude={duplicateExclude}
                  onPrimary={makeOnlyPrimary}
                  onRemove={() => {
                    lines.removeValue(index);
                  }}
                />
              ))
            )}
          </TableBody>
        </Table>
      </div>
      <FieldError errors={listMessages.map((message) => ({ message }))} />
      <div>
        <Button type="button" variant="outline" disabled={!canAdd} onClick={addPerson}>
          <Plus />
          Add contact person
        </Button>
      </div>
    </div>
  );
}

function ContactPersonRow({
  form,
  base,
  index,
  withPrimary,
  duplicateExclude,
  onPrimary,
  onRemove,
}: {
  form: AnyFormApi;
  /** `contactPersons[2]` */
  base: string;
  index: number;
  withPrimary: boolean;
  duplicateExclude: DuplicateExclude | null;
  onPrimary: (index: number) => void;
  onRemove: () => void;
}) {
  const personNo = String(index + 1);
  return (
    <TableRow>
      <TableCell>{personNo}</TableCell>
      <TableCell>
        <PersonTextCell form={form} name={`${base}.name`} label={`Name, person ${personNo}`} />
      </TableCell>
      <TableCell>
        <PersonTextCell
          form={form}
          name={`${base}.designation`}
          label={`Designation, person ${personNo}`}
        />
      </TableCell>
      <TableCell>
        <PersonTextCell
          form={form}
          name={`${base}.mobile`}
          label={`Mobile, person ${personNo}`}
          type="tel"
          duplicates={{ check: 'mobile', exclude: duplicateExclude }}
        />
      </TableCell>
      <TableCell>
        <PersonTextCell
          form={form}
          name={`${base}.email`}
          label={`Email, person ${personNo}`}
          type="email"
          duplicates={{ check: 'email', exclude: duplicateExclude }}
        />
      </TableCell>
      {withPrimary && (
        <TableCell>
          <PersonPrimaryCell
            form={form}
            name={`${base}.isPrimary`}
            label={`Primary, person ${personNo}`}
            onTurnedOn={() => {
              onPrimary(index);
            }}
          />
        </TableCell>
      )}
      <TableCell>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={`Remove person ${personNo}`}
          onClick={onRemove}
        >
          <Trash2 />
        </Button>
      </TableCell>
    </TableRow>
  );
}

/**
 * One text cell of a person (sent as typed: the backend trims and validates). With `duplicates`,
 * a value another record already uses shows a hint under the cell once the cell loses focus.
 */
function PersonTextCell({
  form,
  name,
  label,
  type = 'text',
  duplicates,
}: {
  form: AnyFormApi;
  /** Field name, e.g. `contactPersons[2].name`. */
  name: string;
  /** Accessible name, e.g. "Name, person 3" (the table header is visual). */
  label: string;
  type?: 'text' | 'tel' | 'email';
  duplicates?: { check: DuplicateField; exclude: DuplicateExclude | null };
}) {
  const props = useLineField<string>(form, name);
  // Always called (hook order); without `duplicates` its value is empty, so it never asks.
  const duplicateCheck = useDuplicateCheck(
    duplicates?.check ?? 'mobile',
    duplicates === undefined ? '' : props.value,
    duplicates?.exclude ?? null,
  );
  const warningId = duplicateCheck.matches.length > 0 ? `${name}-duplicates` : undefined;
  const describedBy = [warningId, props.errorId].filter(Boolean).join(' ') || undefined;
  return (
    <div className="flex flex-col gap-1">
      <Input
        id={props.id}
        name={props.name}
        type={type}
        autoComplete="off"
        aria-label={label}
        aria-invalid={props.invalid || undefined}
        aria-describedby={describedBy}
        value={props.value}
        onBlur={() => {
          props.onBlur();
          duplicateCheck.onBlur();
        }}
        onChange={(event) => {
          props.onChange(event.target.value);
        }}
      />
      <DuplicateWarning id={warningId} matches={duplicateCheck.matches} />
      <FieldError id={props.errorId} errors={props.messages.map((message) => ({ message }))} />
    </div>
  );
}

/** The Primary switch of a person; turning it on is reported so the others are turned off. */
function PersonPrimaryCell({
  form,
  name,
  label,
  onTurnedOn,
}: {
  form: AnyFormApi;
  name: string;
  label: string;
  onTurnedOn: () => void;
}) {
  const props = useLineField<boolean>(form, name);
  return (
    <div className="flex flex-col gap-1">
      <Switch
        id={props.id}
        name={props.name}
        checked={props.value}
        aria-label={label}
        aria-invalid={props.invalid || undefined}
        aria-describedby={props.errorId}
        onBlur={props.onBlur}
        onCheckedChange={(checked) => {
          props.onChange(checked);
          if (checked) onTurnedOn();
        }}
      />
      <FieldError id={props.errorId} errors={props.messages.map((message) => ({ message }))} />
    </div>
  );
}
