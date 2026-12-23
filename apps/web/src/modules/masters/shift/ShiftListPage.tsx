import { Download, Plus } from 'lucide-react';
import { Link } from 'react-router';
import type { Shift } from '@erp/shared';
import { Button } from '@/components/ui/button';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import { DataTable } from '@/components/data-table/DataTable';
import { toListQuery } from '@/components/data-table/list-state';
import { useListState } from '@/components/data-table/use-list-state';
import { ActiveBadge } from '@/core/active-status/ActiveBadge';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { Can } from '@/core/permissions/Can';
import { SHIFT_LIST, shiftApi, shiftPaths } from './shift.api';

const column = dataTableColumnHelper<Shift>();
const COLUMNS = column.columns([
  column.accessor('name', { header: 'Name' }),
  column.accessor('startTime', { header: 'Start time', cell: (info) => info.getValue() ?? '' }),
  column.accessor('endTime', {
    header: 'End time',
    cell: (info) => info.getValue() ?? '',
  }),
  column.accessor('isActive', {
    header: 'Status',
    cell: (info) => <ActiveBadge isActive={info.getValue()} />,
  }),
]);

/** `/masters/shifts`: shifts, searched, sorted and paged on the server. */
export function ShiftListPage() {
  const list = useListState(SHIFT_LIST);
  const query = shiftApi.useList(toListQuery(list.state));
  const exportExcel = shiftApi.useExport();

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Shifts"
        description="Working shifts, such as Day and Night, chosen on a production entry."
        actions={
          <>
            <Can permission="masters.shift.export">
              <Button
                variant="outline"
                disabled={exportExcel.isPending}
                onClick={() => {
                  exportExcel.mutate(toListQuery(list.state, { paging: false }));
                }}
              >
                <Download />
                {exportExcel.isPending ? 'Exporting…' : 'Export Excel'}
              </Button>
            </Can>
            <Can permission="masters.shift.create">
              <Button asChild>
                <Link to={shiftPaths.create}>
                  <Plus />
                  New shift
                </Link>
              </Button>
            </Can>
          </>
        }
      />
      <FormAlert
        message={
          exportExcel.isError ? serverFormErrors(exportExcel.error, { fields: [] }).form : null
        }
      />
      <DataTable
        columns={COLUMNS}
        list={list}
        query={query}
        rowHref={(shift) => shiftPaths.view(shift.id)}
        searchPlaceholder="Search name…"
        emptyMessage="No shifts yet."
      />
    </div>
  );
}
