import { PROJECT_STATUSES } from '@erp/shared';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { ListController } from '@/components/data-table/use-list-state';
import { recordOptions } from '@/core/forms/select-options';

/** Radix Select has no empty value, so "no filter" is this sentinel (never sent to the API). */
const ALL = 'all';
const STATUS_OPTIONS = recordOptions(PROJECT_STATUSES);

/** The project lifecycle status (`?projectStatus=ACTIVE`), options from the backend's list. */
export function ProjectStatusFilter<S extends string>({ list }: { list: ListController<S> }) {
  return (
    <Select
      value={list.state.filters.projectStatus ?? ALL}
      onValueChange={(value) => {
        list.update({ filters: { projectStatus: value === ALL ? null : value } });
      }}
    >
      <SelectTrigger aria-label="Project status">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>All statuses</SelectItem>
        {STATUS_OPTIONS.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Overdue only (`?overdue=true`): target end date passed, not completed / cancelled. */
export function OverdueFilter<S extends string>({ list }: { list: ListController<S> }) {
  return (
    <Select
      value={list.state.filters.overdue ?? ALL}
      onValueChange={(value) => {
        list.update({ filters: { overdue: value === ALL ? null : value } });
      }}
    >
      <SelectTrigger aria-label="Overdue">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>Any due date</SelectItem>
        <SelectItem value="true">Overdue only</SelectItem>
      </SelectContent>
    </Select>
  );
}
