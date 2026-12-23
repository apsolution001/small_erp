import type { DailyProductionTemplate } from '@erp/shared';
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
import { formatDate } from '@/components/document/document-format';
import { isApiError } from '@/core/api/api-error';
import { dailyProductionPaths, useDailyProductionTemplates } from '../daily-production.api';

const itemNames = (items: DailyProductionTemplate['finishedGoods']) =>
  items.map((item) => item.name).join(', ');

/** Every typed word must be in the code or name of some item of the entry. */
function matchesSearch(template: DailyProductionTemplate, search: string): boolean {
  const text = [...template.finishedGoods, ...template.rawMaterials, ...template.scrap]
    .map((item) => `${item.code} ${item.name}`)
    .join('\n')
    .toLowerCase();
  return search
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}

function TemplateText({ template }: { template: DailyProductionTemplate }) {
  const finishedGoods = itemNames(template.finishedGoods);
  const rawMaterials = `from ${itemNames(template.rawMaterials)}`;
  return (
    <div className="flex min-w-0 flex-col">
      <span className="truncate" title={finishedGoods}>
        {finishedGoods}
      </span>
      <span className="truncate text-xs text-muted-foreground" title={rawMaterials}>
        {rawMaterials}
      </span>
      <span className="truncate text-xs text-muted-foreground">
        {`${template.number} · ${formatDate(template.documentDate)}`}
      </span>
    </div>
  );
}

/**
 * Starts a new entry from an earlier production: picking a row opens Copy to New of that entry.
 * Filtered here instead of by cmdk, which would reorder the rows (the server sends newest first).
 */
export function ProductionTemplatesButton() {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const navigate = useNavigate();
  const templates = useDailyProductionTemplates(open);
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
    emptyMessage = 'No templates yet. Post a production entry and it appears here.';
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
            placeholder="Search by item code or name…"
            value={search}
            onValueChange={setSearch}
          />
          <CommandList>
            <CommandEmpty>{emptyMessage}</CommandEmpty>
            {matches.length > 0 && (
              <CommandGroup>
                {matches.map((template) => (
                  <CommandItem
                    key={template.entryId}
                    value={template.entryId}
                    onSelect={() => {
                      void navigate(dailyProductionPaths.copy(template.entryId));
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
