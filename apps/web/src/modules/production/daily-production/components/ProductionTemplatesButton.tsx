import type { ProductionTemplate } from '@erp/shared';
import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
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
import { dailyProductionPaths, useProductionTemplates } from '../daily-production.api';

const itemNames = (lines: ProductionTemplate['fgLines']) =>
  [...new Set(lines.map((line) => line.item.name))].join(', ');

/** Every typed word must be in the template's name or in the code or name of one of its items. */
function matchesSearch(template: ProductionTemplate, search: string): boolean {
  const lines = [...template.fgLines, ...template.rmLines, ...template.scrapLines];
  const text = [template.name, ...lines.map(({ item }) => `${item.code} ${item.name}`)]
    .join('\n')
    .toLowerCase();
  return search
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}

function TemplateText({ template }: { template: ProductionTemplate }) {
  const items = `${itemNames(template.fgLines)} from ${itemNames(template.rmLines)}`;
  return (
    <div className="flex min-w-0 flex-col">
      <span className="truncate" title={template.name}>
        {template.name}
      </span>
      <span className="truncate text-xs text-muted-foreground" title={items}>
        {items}
      </span>
    </div>
  );
}

/**
 * Starts a new entry from a saved template: picking a row opens the form with its items filled in.
 * Filtered here instead of by cmdk, which would reorder the rows (the server sorts by name).
 */
export function ProductionTemplatesButton() {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const navigate = useNavigate();
  const templates = useProductionTemplates(open);
  const items = templates.data?.items;
  const matches = items?.filter((template) => matchesSearch(template, search)) ?? [];

  let emptyMessage = 'No match.';
  if (items === undefined) {
    emptyMessage = 'Loading…';
    if (templates.isError) {
      emptyMessage = isApiError(templates.error)
        ? templates.error.message
        : 'Could not load the templates.';
    }
  } else if (items.length === 0) {
    emptyMessage = 'No templates yet. Open a production entry and press “Save as template”.';
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setSearch('');
      }}
    >
      <PopoverTrigger asChild>
        <Button type="button" variant="outline">
          Templates
          <ChevronDown />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-96 max-w-[calc(100vw-2rem)] p-0" align="end">
        <Command shouldFilter={false} label="Production templates">
          <CommandInput
            placeholder="Search by template or item name…"
            value={search}
            onValueChange={setSearch}
          />
          <CommandList>
            <CommandEmpty>{emptyMessage}</CommandEmpty>
            {matches.length > 0 && (
              <CommandGroup>
                {matches.map((template) => (
                  <CommandItem
                    key={template.id}
                    value={template.id}
                    onSelect={() => {
                      void navigate(dailyProductionPaths.fromTemplate(template.id));
                    }}
                  >
                    <TemplateText template={template} />
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
