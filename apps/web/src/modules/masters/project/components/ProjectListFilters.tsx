import { PROJECT_STATUSES } from '@erp/shared';
import type { ListController } from '@/components/data-table/use-list-state';
import { recordOptions } from '@/core/forms/select-options';
import { SearchableSelect } from '@/core/options/SearchableSelect';

/** The dropdown's value for "no filter" (never sent to the API). */
const ALL = 'all';
const STATUS_OPTIONS = recordOptions(PROJECT_STATUSES);

/** The project lifecycle status (`?projectStatus=ACTIVE`), options from the backend's list. */
export function ProjectStatusFilter<S extends string>({ list }: { list: ListController<S> }) {
  return (
    <SearchableSelect
      aria-label="Project status"
      width="fit"
      options={[{ value: ALL, label: 'All statuses' }, ...STATUS_OPTIONS]}
      value={list.state.filters.projectStatus ?? ALL}
      onChange={(value) => {
        list.update({ filters: { projectStatus: value === ALL ? null : value } });
      }}
    />
  );
}

/** Overdue only (`?overdue=true`): target end date passed, not completed / cancelled. */
export function OverdueFilter<S extends string>({ list }: { list: ListController<S> }) {
  return (
    <SearchableSelect
      aria-label="Overdue"
      width="fit"
      options={[
        { value: ALL, label: 'Any due date' },
        { value: 'true', label: 'Overdue only' },
      ]}
      value={list.state.filters.overdue ?? ALL}
      onChange={(value) => {
        list.update({ filters: { overdue: value === ALL ? null : value } });
      }}
    />
  );
}
