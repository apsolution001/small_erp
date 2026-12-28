import type { Option } from '@erp/shared';
import { useQuery } from '@tanstack/react-query';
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
import { ActiveBadge } from '../active-status/ActiveBadge';
import { isApiError } from '../api/api-error';
import { useDebouncedValue } from '../hooks/use-debounced-value';
import {
  optionLabel,
  optionsQuery,
  placeholderOptions,
  resolveSelectedOption,
  selectableOptions,
  TRUNCATED_HINT,
  type OptionsSource,
} from './options';

const SEARCH_DELAY_MS = 250;

export interface OptionsComboboxProps {
  readonly id?: string;
  readonly source: OptionsSource;
  /** The chosen record id, or `null`. */
  readonly value: string | null;
  /**
   * The chosen record when the screen already has it (a saved line's item): its name shows without
   * a request while the dropdown is closed. Ignored when it is not the record in `value`.
   */
  readonly knownOption?: Option | null;
  readonly onChange: (id: string | null, option: Option | null) => void;
  readonly placeholder?: string;
  /** Offer "Clear" (optional references). */
  readonly clearable?: boolean;
  readonly disabled?: boolean;
  readonly invalid?: boolean;
  readonly describedBy?: string;
  readonly onBlur?: () => void;
}

/**
 * Server-searched dropdown for a master reference (shadcn Popover + Command). The server filters,
 * so cmdk's own filter is off. The saved value is requested with `include`, so its name shows even
 * when it is not in the first 50 or is inactive (then with an "Inactive" badge). A closed dropdown
 * whose chosen record is known (`knownOption`, or picked here) requests nothing; opening it does.
 */
export function OptionsCombobox({
  id,
  source,
  value,
  knownOption = null,
  onChange,
  placeholder = 'Choose…',
  clearable = false,
  disabled = false,
  invalid = false,
  describedBy,
  onBlur,
}: OptionsComboboxProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<Option | null>(null);
  const debouncedSearch = useDebouncedValue(search, SEARCH_DELAY_MS);
  const givenOption = resolveSelectedOption(value, undefined, knownOption);
  const known = resolveSelectedOption(value, undefined, picked) ?? givenOption;
  // Closed: only load when the saved value's name is not known yet.
  const query = optionsQuery(open ? debouncedSearch : '', value);
  const options = useQuery({
    queryKey: [...source.key, query],
    queryFn: ({ signal }) => source.fetch(query, signal),
    enabled: open || (value !== null && value !== '' && known === null),
    placeholderData: (previous, previousQuery) =>
      placeholderOptions(previous, previousQuery?.queryKey, source.key, value) ??
      (givenOption === null ? undefined : { items: [givenOption], truncated: false }),
  });
  const selected = resolveSelectedOption(value, options.data?.items, known);
  const items = selectableOptions(options.data?.items ?? [], value);

  const choose = (option: Option | null) => {
    setPicked(option);
    onChange(option?.id ?? null, option);
    setSearch('');
    setOpen(false);
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setSearch('');
          onBlur?.();
        }
      }}
    >
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          disabled={disabled}
          className="w-full justify-between font-normal"
        >
          <span className="flex min-w-0 items-center gap-2">
            <span className={selected === null ? 'truncate text-muted-foreground' : 'truncate'}>
              {selected !== null
                ? optionLabel(selected)
                : value !== null && value !== '' && options.isPending
                  ? 'Loading…'
                  : placeholder}
            </span>
            {selected !== null && !selected.isActive && <ActiveBadge isActive={false} />}
          </span>
          <ChevronsUpDown className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput placeholder="Search…" value={search} onValueChange={setSearch} />
          <CommandList>
            {options.isError ? (
              <CommandEmpty>
                {isApiError(options.error) ? options.error.message : 'Could not load the list.'}
              </CommandEmpty>
            ) : options.isPending ? (
              <CommandEmpty>Searching…</CommandEmpty>
            ) : (
              <CommandEmpty>{source.emptyText ?? 'No match.'}</CommandEmpty>
            )}
            {items.length > 0 && (
              <CommandGroup heading={options.data?.truncated ? TRUNCATED_HINT : undefined}>
                {items.map((option) => (
                  <CommandItem
                    key={option.id}
                    value={option.id}
                    data-checked={option.id === value}
                    onSelect={() => {
                      choose(option);
                    }}
                  >
                    <span className="truncate">{optionLabel(option)}</span>
                    {!option.isActive && <ActiveBadge isActive={false} />}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {clearable && value !== null && value !== '' && (
              <CommandGroup>
                <CommandItem
                  value="__clear__"
                  onSelect={() => {
                    choose(null);
                  }}
                >
                  Clear
                </CommandItem>
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
