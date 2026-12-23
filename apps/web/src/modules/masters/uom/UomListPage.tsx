import { Download, Plus } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import type { Uom } from '@erp/shared';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import { DataTable } from '@/components/data-table/DataTable';
import { toListQuery } from '@/components/data-table/list-state';
import { useListState } from '@/components/data-table/use-list-state';
import { ActiveBadge } from '@/core/active-status/ActiveBadge';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { ImportExcelButton } from '@/core/excel-import/ImportExcelButton';
import { Can } from '@/core/permissions/Can';
import { UOM_LIST, uomApi, uomPaths } from './uom.api';

const column = dataTableColumnHelper<Uom>();
const COLUMNS = column.columns([
  column.accessor('code', { header: 'Code' }),
  column.accessor('name', { header: 'Name' }),
  column.accessor('decimals', { header: 'Decimals', meta: { align: 'end' } }),
  column.accessor('isActive', {
    header: 'Status',
    cell: (info) => <ActiveBadge isActive={info.getValue()} />,
  }),
]);

/** `/masters/uoms`: units, searched, sorted and paged on the server. */
export function UomListPage() {
  const list = useListState(UOM_LIST);
  const query = uomApi.useList(toListQuery(list.state));
  const exportExcel = uomApi.useExport();

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Units (UOM)"
        description="Units used for item quantities, such as KG, NOS or MTR."
        actions={
          <>
            <Can permission="masters.uom.export">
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
            <ImportExcelButton target="uom" invalidate={uomApi.keys.all} />
            <Can permission="masters.uom.create">
              <Button asChild>
                <Link to={uomPaths.create}>
                  <Plus />
                  New unit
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
        rowHref={(uom) => uomPaths.view(uom.id)}
        searchPlaceholder="Search code or name…"
        emptyMessage="No units yet."
      />
    </div>
  );
}
