import { Download, Plus } from 'lucide-react';
import { Link } from 'react-router';
import type { Warehouse } from '@erp/shared';
import { Button } from '@/components/ui/button';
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
import { WAREHOUSE_LIST, warehouseApi, warehousePaths } from './warehouse.api';

const column = dataTableColumnHelper<Warehouse>();
const COLUMNS = column.columns([
  column.accessor('code', { header: 'Code' }),
  column.accessor('name', { header: 'Name' }),
  column.accessor('address', {
    header: 'Address',
    cell: (info) => info.getValue() ?? '',
  }),
  column.accessor('isActive', {
    header: 'Status',
    cell: (info) => <ActiveBadge isActive={info.getValue()} />,
  }),
]);

/** `/masters/warehouses`: warehouses, searched, sorted and paged on the server. */
export function WarehouseListPage() {
  const list = useListState(WAREHOUSE_LIST);
  const query = warehouseApi.useList(toListQuery(list.state));
  const exportExcel = warehouseApi.useExport();

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Warehouses"
        description="Places where stock is kept."
        actions={
          <>
            <Can permission="masters.warehouse.export">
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
            <ImportExcelButton target="warehouse" invalidate={warehouseApi.keys.all} />
            <Can permission="masters.warehouse.create">
              <Button asChild>
                <Link to={warehousePaths.create}>
                  <Plus />
                  New warehouse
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
        rowHref={(warehouse) => warehousePaths.view(warehouse.id)}
        searchPlaceholder="Search code or name…"
        emptyMessage="No warehouses yet."
      />
    </div>
  );
}
