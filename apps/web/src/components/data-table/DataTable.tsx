import type { UseQueryResult } from '@tanstack/react-query';
import { useTable, type ColumnVisibilityState } from '@tanstack/react-table';
import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { cn } from '@/core/lib/cn';
import { dataTableFeatures, type DataTableColumns } from './columns';
import { DataTableBodyState } from './DataTableBodyState';
import { DataTablePagination } from './DataTablePagination';
import { DataTableToolbar } from './DataTableToolbar';
import { SortableHeader } from './SortableHeader';
import type { ListController } from './use-list-state';

/** One page of a list, as every list endpoint returns it (`listResponseSchema`). */
export interface ListPage<TData> {
  readonly items: readonly TData[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
}

export interface DataTableProps<TData extends { id: string }, S extends string> {
  /** Module-level columns (`dataTableColumnHelper`). */
  readonly columns: DataTableColumns<TData>;
  /** URL list state (`useListState`). */
  readonly list: ListController<S>;
  /** The feature's list query (`<feature>Api.useList(toListQuery(list.state))`). */
  readonly query: UseQueryResult<ListPage<TData>>;
  /** Where a row click goes (the view page). */
  readonly rowHref?: (row: TData) => string;
  readonly searchPlaceholder?: string;
  /** Hide the search box when the list's API has no text search (e.g. the stock ledger). */
  readonly hideSearch?: boolean;
  /** Extra filter controls (e.g. item type), shown after the status filter. */
  readonly filters?: ReactNode;
  /** Hide the Active / Inactive / All filter (lists without active state). */
  readonly hideStatusFilter?: boolean;
  /** Shown when the unfiltered list is empty. */
  readonly emptyMessage?: string;
}

const NO_ROWS: never[] = [];

/**
 * The one list component of the app (TanStack Table v9 + shadcn Table). The server searches,
 * sorts and pages; the state lives in the URL. A feature passes its columns, the URL list state and
 * its list query: nothing else.
 */
export function DataTable<TData extends { id: string }, S extends string>({
  columns,
  list,
  query,
  rowHref,
  searchPlaceholder = 'Search…',
  hideSearch = false,
  filters,
  hideStatusFilter = false,
  emptyMessage = 'Nothing here yet.',
}: DataTableProps<TData, S>) {
  const navigate = useNavigate();
  const [columnVisibility, setColumnVisibility] = useState<ColumnVisibilityState>({});
  const table = useTable({
    features: dataTableFeatures,
    columns,
    data: (query.data?.items as TData[] | undefined) ?? NO_ROWS,
    getRowId: (row) => row.id,
    state: { columnVisibility },
    onColumnVisibilityChange: setColumnVisibility,
  });
  const rows = table.getRowModel().rows;
  const visibleColumnCount = table.getVisibleLeafColumns().length;
  const sortable = list.config.sortable as readonly string[];

  const openRow = (row: TData) => {
    if (rowHref) void navigate(rowHref(row));
  };

  return (
    <div className="flex flex-col gap-4">
      <DataTableToolbar
        list={list}
        table={table}
        searchPlaceholder={searchPlaceholder}
        hideSearch={hideSearch}
        filters={filters}
        hideStatusFilter={hideStatusFilter}
      />
      <div className="overflow-hidden rounded-lg border">
        <Table aria-busy={query.isFetching}>
          <TableHeader>
            {table.getHeaderGroups().map((group) => (
              <TableRow key={group.id}>
                {group.headers.map((header) => (
                  <TableHead
                    key={header.id}
                    className={cn(header.column.columnDef.meta?.align === 'end' && 'text-right')}
                    aria-sort={
                      list.state.sort === header.column.id
                        ? list.state.dir === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : undefined
                    }
                  >
                    {header.isPlaceholder ? null : sortable.includes(header.column.id) ? (
                      <SortableHeader
                        list={list}
                        columnId={header.column.id as S}
                        align={header.column.columnDef.meta?.align}
                      >
                        <table.FlexRender header={header} />
                      </SortableHeader>
                    ) : (
                      <table.FlexRender header={header} />
                    )}
                  </TableHead>
                ))}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody className={cn(query.isPlaceholderData && 'opacity-60')}>
            {rows.length === 0 || query.isError ? (
              <DataTableBodyState
                query={query}
                list={list}
                columnCount={visibleColumnCount}
                emptyMessage={emptyMessage}
              />
            ) : (
              rows.map((row) => (
                <TableRow
                  key={row.id}
                  className={cn(rowHref && 'cursor-pointer')}
                  tabIndex={rowHref ? 0 : undefined}
                  onClick={() => {
                    openRow(row.original);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') openRow(row.original);
                  }}
                >
                  {row.getVisibleCells().map((cell) => (
                    <TableCell
                      key={cell.id}
                      className={cn(cell.column.columnDef.meta?.align === 'end' && 'text-right')}
                    >
                      <table.FlexRender cell={cell} />
                    </TableCell>
                  ))}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
      <DataTablePagination list={list} total={query.data?.total} />
    </div>
  );
}
