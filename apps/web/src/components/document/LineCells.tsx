import type { KeyboardEvent, ReactNode } from 'react';
import type { AnyFormApi } from '@tanstack/react-form';
import { FieldError } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from '@/components/ui/input-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { SelectOption } from '@/core/forms/select-options';
import { OptionsCombobox } from '@/core/options/OptionsCombobox';
import type { OptionsSource } from '@/core/options/options';
import { itemApi } from '@/modules/masters/item/item.api';
import type { DocumentItemRef } from './document-items';
import { useLineField, type LineFieldProps } from './use-line-field';

/** Cells of `DocumentLinesEditor`. Each is labelled for screen readers (the table header is visual). */

interface CellProps {
  readonly form: AnyFormApi;
  /** Field name, e.g. `lines[2].qty`. */
  readonly name: string;
  /** Accessible name, e.g. "Quantity, line 3". */
  readonly label: string;
  /** Enter inside a line (never submits the form from a line; see the editor). */
  readonly onEnter?: () => void;
}

function enterHandler(onEnter: (() => void) | undefined) {
  return (event: KeyboardEvent) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    onEnter?.();
  };
}

/** The cell's server message under the control. */
export function CellError({
  props,
}: {
  props: Pick<LineFieldProps<unknown>, 'errorId' | 'messages'>;
}) {
  return <FieldError id={props.errorId} errors={props.messages.map((message) => ({ message }))} />;
}

/** Item picker (server-searched item dropdown); `locked` shows the item as text instead. */
export function LineItemCell({
  form,
  name,
  label,
  locked,
  item,
  source = itemApi.options,
  onItemChosen,
}: CellProps & {
  readonly locked: boolean;
  /** The chosen item when known (for the locked text). */
  readonly item: DocumentItemRef | null;
  /** Where the items come from; default every item (`itemApi.options`). */
  readonly source?: OptionsSource;
  /** Called after the user picks another item (prefill). */
  readonly onItemChosen?: (itemId: string) => void;
}) {
  const props = useLineField<string>(form, name);
  return (
    <div className="flex flex-col gap-1">
      {locked ? (
        <span id={props.id} aria-label={label}>
          {item === null ? '—' : `${item.code} — ${item.name}`}
        </span>
      ) : (
        <OptionsCombobox
          id={props.id}
          source={source}
          value={props.value === '' ? null : props.value}
          placeholder="Choose an item"
          invalid={props.invalid}
          describedBy={props.errorId}
          onBlur={props.onBlur}
          onChange={(id) => {
            const next = id ?? '';
            if (next === props.value) return;
            props.onChange(next);
            if (next !== '') onItemChosen?.(next);
          }}
        />
      )}
      <CellError props={props} />
    </div>
  );
}

/** Bin picker of one warehouse (server-searched); the value is the bin id, `''` when none. */
export function LineBinCell({
  form,
  name,
  label,
  source,
}: CellProps & { readonly source: OptionsSource }) {
  const props = useLineField<string | null>(form, name);
  const value = props.value === null || props.value === '' ? null : props.value;
  return (
    <div className="flex flex-col gap-1">
      <OptionsCombobox
        id={props.id}
        source={source}
        value={value}
        placeholder="Choose a bin"
        invalid={props.invalid}
        describedBy={props.errorId}
        onBlur={props.onBlur}
        onChange={(id) => {
          props.onChange(id ?? '');
        }}
      />
      <span className="sr-only">{label}</span>
      <CellError props={props} />
    </div>
  );
}

/** A decimal typed as text (quantity, rate, discount %), with an optional unit after it. */
export function LineNumberCell({
  form,
  name,
  label,
  onEnter,
  decimals,
  suffix,
  note = null,
  hint = null,
  onEdited,
}: CellProps & {
  /** Allowed decimals, for the phone keypad only. */
  readonly decimals?: number;
  /** Shown after the input, e.g. the unit `KG` or `%`. */
  readonly suffix?: ReactNode;
  /** What the value amounts to, under the input (e.g. "= 24 PCS", "per BOX"). */
  readonly note?: string | null;
  /** A note under the input that never blocks saving (e.g. below the minimum order). */
  readonly hint?: string | null;
  /** Called after the user typed (not when the form fills the value). */
  readonly onEdited?: () => void;
}) {
  const props = useLineField<string>(form, name);
  const noteId = note === null ? undefined : `${name}-note`;
  const hintId = hint === null ? undefined : `${name}-hint`;
  const inputProps = {
    id: props.id,
    name: props.name,
    type: 'text',
    inputMode: decimals === 0 ? ('numeric' as const) : ('decimal' as const),
    autoComplete: 'off',
    'aria-label': label,
    'aria-invalid': props.invalid || undefined,
    'aria-describedby': [noteId, hintId, props.errorId].filter(Boolean).join(' ') || undefined,
    value: props.value,
    onBlur: props.onBlur,
    onKeyDown: enterHandler(onEnter),
    onChange: (event: { target: { value: string } }) => {
      props.onChange(event.target.value);
      onEdited?.();
    },
  };
  return (
    <div className="flex flex-col gap-1">
      {suffix === undefined ? (
        <Input {...inputProps} />
      ) : (
        <InputGroup>
          <InputGroupInput {...inputProps} />
          <InputGroupAddon align="inline-end">
            <InputGroupText>{suffix}</InputGroupText>
          </InputGroupAddon>
        </InputGroup>
      )}
      {note !== null && (
        <p id={noteId} className="text-sm text-muted-foreground">
          {note}
        </p>
      )}
      {hint !== null && (
        <p id={hintId} role="status" className="text-sm text-muted-foreground">
          {hint}
        </p>
      )}
      <CellError props={props} />
    </div>
  );
}

/** A small fixed list from the backend constants (GST rate, add / remove). */
export function LineSelectCell({
  form,
  name,
  label,
  options,
  placeholder = 'Choose…',
}: CellProps & { readonly options: readonly SelectOption[]; readonly placeholder?: string }) {
  const props = useLineField<string>(form, name);
  return (
    <div className="flex flex-col gap-1">
      <Select
        name={props.name}
        value={props.value}
        onValueChange={props.onChange}
        onOpenChange={(open) => {
          if (!open) props.onBlur();
        }}
      >
        <SelectTrigger
          id={props.id}
          className="w-full"
          aria-label={label}
          aria-invalid={props.invalid || undefined}
          aria-describedby={props.errorId}
        >
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <CellError props={props} />
    </div>
  );
}
