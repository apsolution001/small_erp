import { ChevronsUpDown } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { matchesSearch, type SelectOption } from '../forms/select-options';

export interface SearchableSelectProps {
  readonly id?: string;
  /** The form field's name. */
  readonly name?: string;
  /** The chosen option's value; `''` (or a value not in `options`) shows the placeholder. */
  readonly value: string;
  /** Called only when another option than the present one is chosen. */
  readonly onChange: (value: string) => void;
  readonly options: readonly SelectOption[];
  readonly placeholder?: string;
  readonly required?: boolean;
  readonly disabled?: boolean;
  readonly invalid?: boolean;
  readonly describedBy?: string;
  /** Accessible name, where no `<label>` points at `id`. */
  readonly 'aria-label'?: string;
  /** Called when the list closes. */
  readonly onBlur?: () => void;
  readonly size?: 'default' | 'sm';
  /** `full`: as wide as its container (form fields); `fit`: as wide as its text (list filters). */
  readonly width?: 'full' | 'fit';
}

/**
 * Searchable dropdown for a SMALL fixed list, filtered in the browser by label (shadcn Popover +
 * Command). The records of a master use `OptionsCombobox` (server search) instead.
 */
export function SearchableSelect({
  id,
  name,
  value,
  onChange,
  options,
  placeholder = 'Choose…',
  required = false,
  disabled = false,
  invalid = false,
  describedBy,
  'aria-label': ariaLabel,
  onBlur,
  size = 'default',
  width = 'full',
}: SearchableSelectProps) {
  const [open, setOpen] = useState(false);
  const selected = options.find((option) => option.value === value);

  const close = () => {
    setOpen(false);
    onBlur?.();
  };

  return (
    // Modal: inside a Dialog the list can be scrolled only when the popover holds the scroll lock.
    <Popover
      modal
      open={open}
      onOpenChange={(next) => {
        if (next) setOpen(true);
        else close();
      }}
    >
      <PopoverTrigger asChild>
        <Button
          id={id}
          name={name}
          type="button"
          variant="outline"
          size={size}
          role="combobox"
          aria-expanded={open}
          aria-label={ariaLabel}
          aria-required={required || undefined}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          data-placeholder={selected === undefined ? '' : undefined}
          disabled={disabled}
          className={
            width === 'full'
              ? 'w-full justify-between font-normal'
              : 'w-fit justify-between font-normal'
          }
          onKeyDown={(event) => {
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
            event.preventDefault();
            setOpen(true);
          }}
        >
          <span className={selected === undefined ? 'truncate text-muted-foreground' : 'truncate'}>
            {selected === undefined ? placeholder : selected.label}
          </span>
          <ChevronsUpDown className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-48 p-0" align="start">
        <OptionList
          options={options}
          value={value}
          onChoose={(next) => {
            if (next !== value) onChange(next);
            close();
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/** The search box and the list. Mounted only while open, so every opening starts unfiltered. */
function OptionList({
  options,
  value,
  onChoose,
}: {
  options: readonly SelectOption[];
  value: string;
  onChoose: (value: string) => void;
}) {
  const [search, setSearch] = useState('');
  // cmdk tells items apart by a trimmed text; the position is always unique, a value may not be.
  const entries = options.map((option, index) => ({ option, itemId: String(index) }));
  const matches = entries.filter(({ option }) => matchesSearch(option.label, search));
  const chosen = entries.find(({ option }) => option.value === value);

  return (
    // The chosen item starts highlighted, which also scrolls the list to it.
    <Command shouldFilter={false} defaultValue={chosen?.itemId}>
      <CommandInput placeholder="Search…" value={search} onValueChange={setSearch} />
      <CommandList>
        <CommandEmpty>No match.</CommandEmpty>
        {matches.length > 0 && (
          <CommandGroup>
            {matches.map(({ option, itemId }) => (
              <CommandItem
                key={itemId}
                value={itemId}
                data-checked={option.value === value}
                onSelect={() => {
                  onChoose(option.value);
                }}
              >
                <span className="min-w-0 break-words">{option.label}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>
    </Command>
  );
}
