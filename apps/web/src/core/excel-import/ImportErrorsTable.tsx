import { useQuery } from '@tanstack/react-query';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import { DataTable } from '@/components/data-table/DataTable';
import { useLocalListState } from '@/components/data-table/use-local-list-state';
import { errorPage, IMPORT_ERRORS_LIST, type ImportErrorRow } from './import-errors';

const column = dataTableColumnHelper<ImportErrorRow>();
const COLUMNS = column.columns([
  column.accessor('row', {
    header: 'Row',
    cell: (info) => info.getValue() ?? 'File',
    meta: { align: 'end' },
  }),
  column.accessor('column', { header: 'Column', cell: (info) => info.getValue() ?? '—' }),
  column.accessor('message', { header: 'Error' }),
]);

/**
 * Every error of an import preview in the shared DataTable (row number, column, message). The rows
 * are already in the browser, so the list state lives in React state (not the page URL) and each
 * page is cut locally. `version` changes with every new preview.
 */
export function ImportErrorsTable({
  rows,
  version,
}: {
  rows: readonly ImportErrorRow[];
  version: number;
}) {
  const list = useLocalListState(IMPORT_ERRORS_LIST);
  const query = useQuery({
    queryKey: ['excel-import', 'errors', version, list.state],
    queryFn: () => errorPage(rows, list.state),
    initialData: () => errorPage(rows, list.state),
    staleTime: Infinity,
    gcTime: 0,
  });

  return (
    <DataTable
      columns={COLUMNS}
      list={list}
      query={query}
      hideStatusFilter
      searchPlaceholder="Search errors…"
      emptyMessage="No errors."
    />
  );
}
