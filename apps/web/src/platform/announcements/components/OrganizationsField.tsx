import { OPTIONS_LIMIT } from '@erp/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronsUpDown, X } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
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
import { isApiError } from '@/core/api/api-error';
import { FieldShell } from '@/core/forms/FieldShell';
import { useFieldProps } from '@/core/forms/use-field-props';
import { useDebouncedValue } from '@/core/hooks/use-debounced-value';
import { TRUNCATED_HINT } from '@/core/options/options';
import { platformApi } from '../../platform.api';

const SEARCH_DELAY_MS = 250;
/** The organization list's own search limit (`pageQuerySchema`). */
const SEARCH_MAX = 100;

export interface OrganizationName {
  id: string;
  name: string;
}

/**
 * Several organizations, searched by name on the server (the organization list, first 50 by
 * name). shadcn has no multi-select, so this is Popover + Command (like `OptionsCombobox`) with a
 * checked row per chosen organization and the chosen ones shown as removable badges. The value is
 * the list of ids; names of organizations chosen before (edit) come from `known`. Render inside
 * `form.AppField` (it reads the field context).
 */
export function OrganizationsField({
  label,
  description,
  known,
}: {
  label: string;
  description?: string;
  /** Names of the organizations already saved on the announcement. */
  known: readonly OrganizationName[];
}) {
  const props = useFieldProps<string[]>(description !== undefined);
  const value = props.value;
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [names, setNames] = useState<ReadonlyMap<string, string>>(
    () => new Map(known.map((organization) => [organization.id, organization.name])),
  );
  const debouncedSearch = useDebouncedValue(search.trim().slice(0, SEARCH_MAX), SEARCH_DELAY_MS);
  const options = useQuery({
    queryKey: ['platform', 'organizations', 'announcement-picker', debouncedSearch],
    queryFn: ({ signal }) =>
      platformApi.organizations(
        { q: debouncedSearch, sort: 'name', dir: 'asc', page: 1, pageSize: OPTIONS_LIMIT },
        signal,
      ),
    enabled: open,
    placeholderData: keepPreviousData,
  });
  const chosen = new Set(value);
  const items = options.data?.items ?? [];

  const toggle = (organization: OrganizationName) => {
    setNames((previous) => new Map(previous).set(organization.id, organization.name));
    props.onChange(
      chosen.has(organization.id)
        ? value.filter((id) => id !== organization.id)
        : [...value, organization.id],
    );
  };

  return (
    <FieldShell props={props} label={label} description={description}>
      <div className="flex flex-col gap-2">
        <Popover
          open={open}
          onOpenChange={(next) => {
            setOpen(next);
            if (!next) {
              setSearch('');
              props.onBlur();
            }
          }}
        >
          <PopoverTrigger asChild>
            <Button
              id={props.id}
              type="button"
              variant="outline"
              role="combobox"
              aria-expanded={open}
              aria-invalid={props.invalid || undefined}
              aria-describedby={props.describedBy}
              className="w-full justify-between font-normal"
            >
              <span className={value.length === 0 ? 'text-muted-foreground' : undefined}>
                {value.length === 0
                  ? 'Choose organizations…'
                  : `${String(value.length)} organization(s) chosen`}
              </span>
              <ChevronsUpDown className="text-muted-foreground" />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-(--radix-popover-trigger-width) p-0" align="start">
            <Command shouldFilter={false}>
              <CommandInput
                placeholder="Search organizations…"
                value={search}
                onValueChange={setSearch}
              />
              <CommandList>
                <CommandEmpty>
                  {options.isError
                    ? isApiError(options.error)
                      ? options.error.message
                      : 'Could not load the list.'
                    : options.isPending
                      ? 'Searching…'
                      : 'No match.'}
                </CommandEmpty>
                {items.length > 0 && (
                  <CommandGroup
                    heading={
                      options.data !== undefined && options.data.total > items.length
                        ? TRUNCATED_HINT
                        : undefined
                    }
                  >
                    {items.map((organization) => (
                      <CommandItem
                        key={organization.id}
                        value={organization.id}
                        data-checked={chosen.has(organization.id)}
                        onSelect={() => {
                          toggle(organization);
                        }}
                      >
                        <span className="truncate">{organization.name}</span>
                      </CommandItem>
                    ))}
                  </CommandGroup>
                )}
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
        {value.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {value.map((id) => {
              const name = names.get(id) ?? 'Organization';
              return (
                <Badge key={id} variant="secondary">
                  {name}
                  <button
                    type="button"
                    aria-label={`Remove ${name}`}
                    onClick={() => {
                      props.onChange(value.filter((other) => other !== id));
                    }}
                  >
                    <X />
                  </button>
                </Badge>
              );
            })}
          </div>
        )}
      </div>
    </FieldShell>
  );
}
