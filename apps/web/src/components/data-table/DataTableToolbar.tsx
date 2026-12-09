import type { ActiveFilter } from '@erp/shared';
import type { RowData, Table } from '@tanstack/react-table';
import type { ReactNode } from 'react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ACTIVE_FILTER_OPTIONS } from '@/core/active-status/active-status';
import type { DataTableFeatures } from './columns';
import { DataTableColumnsMenu } from './DataTableColumnsMenu';
import { DataTableSearch } from './DataTableSearch';
import type { ListController } from './use-list-state';

/** Search, status filter (Active / Inactive / All), the feature's extra filters, column menu. */
export function DataTableToolbar<TData extends RowData, S extends string>({
  list,
  table,
  searchPlaceholder,
  hideSearch,
  filters,
  hideStatusFilter,
}: {
  list: ListController<S>;
  table: Pick<Table<DataTableFeatures, TData>, 'getAllLeafColumns'>;
  searchPlaceholder: string;
  hideSearch: boolean;
  filters: ReactNode;
  hideStatusFilter: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {!hideSearch && (
        <DataTableSearch
          value={list.state.q}
          placeholder={searchPlaceholder}
          onSearch={(q) => {
            list.update({ q }, { replace: true });
          }}
        />
      )}
      {!hideStatusFilter && (
        <Select
          value={list.state.status}
          onValueChange={(status) => {
            list.update({ status: status as ActiveFilter });
          }}
        >
          <SelectTrigger aria-label="Status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ACTIVE_FILTER_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {filters}
      <div className="ml-auto">
        <DataTableColumnsMenu columns={table.getAllLeafColumns()} />
      </div>
    </div>
  );
}
