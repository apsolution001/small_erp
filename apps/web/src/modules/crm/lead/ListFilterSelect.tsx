import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { ListController } from '@/components/data-table/use-list-state';
import type { SelectOption } from '@/core/forms/select-options';

/** Radix Select has no empty value, so "no filter" is this sentinel (never sent to the API). */
const ALL = 'all';

/**
 * A fixed-list filter of a CRM list (lead status, source, follow-up type …), kept in the list
 * state (`?status=NEW`). Options come from the shared constants via `select-options.ts`.
 */
export function ListFilterSelect<S extends string>({
  list,
  name,
  label,
  allLabel,
  options,
}: {
  list: ListController<S>;
  /** The filter's name in the list config's `filters` (and the API query). */
  name: string;
  /** Accessible name of the trigger. */
  label: string;
  /** Shown when not filtered, e.g. "All statuses". */
  allLabel: string;
  options: readonly SelectOption[];
}) {
  return (
    <Select
      value={list.state.filters[name] ?? ALL}
      onValueChange={(value) => {
        list.update({ filters: { [name]: value === ALL ? null : value } });
      }}
    >
      <SelectTrigger aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{allLabel}</SelectItem>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
