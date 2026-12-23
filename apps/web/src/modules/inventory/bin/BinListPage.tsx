import type { Bin } from '@erp/shared';
import { Download, Plus } from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import { DataTable } from '@/components/data-table/DataTable';
import { toListQuery } from '@/components/data-table/list-state';
import { UrlFilterCombobox } from '@/components/document/DocumentListFilters';
import { useDocumentList } from '@/components/document/use-document-list';
import { ActiveBadge } from '@/core/active-status/ActiveBadge';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { Can } from '@/core/permissions/Can';
import { warehouseApi } from '@/modules/masters/warehouse/warehouse.api';
import { BIN_LIST, BIN_URL_FILTERS, binApi, binPaths } from './bin.api';

const column = dataTableColumnHelper<Bin>();
// Column ids are the server's sort names (code, name, warehouse).
const COLUMNS = column.columns([
  column.accessor((bin) => bin.warehouse.code, { id: 'warehouse', header: 'Warehouse' }),
  column.accessor('code', { header: 'Code' }),
  column.accessor('name', { header: 'Name' }),
  column.accessor('isActive', {
    header: 'Status',
    cell: (info) => <ActiveBadge isActive={info.getValue()} />,
  }),
]);

/** `/inventory/bins`: bins of every warehouse, searched, filtered by warehouse, sorted, paged. */
export function BinListPage() {
  const { list, urlFilters } = useDocumentList(BIN_LIST, BIN_URL_FILTERS);
  const { warehouseId } = urlFilters.values;
  const query = useMemo(
    () => ({ ...toListQuery(list.state), ...(warehouseId === undefined ? {} : { warehouseId }) }),
    [list.state, warehouseId],
  );
  const rows = binApi.useList(query);
  const exportExcel = binApi.useExport();

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Bins"
        description="Places inside a warehouse that uses bins, such as A-01-03 (aisle, rack, shelf)."
        actions={
          <>
            <Can permission="inventory.bin.export">
              <Button
                variant="outline"
                disabled={exportExcel.isPending}
                onClick={() => {
                  exportExcel.mutate({
                    ...toListQuery(list.state, { paging: false }),
                    ...(warehouseId === undefined ? {} : { warehouseId }),
                  });
                }}
              >
                <Download />
                {exportExcel.isPending ? 'Exporting…' : 'Export Excel'}
              </Button>
            </Can>
            <Can permission="inventory.bin.create">
              <Button asChild>
                <Link to={binPaths.create}>
                  <Plus />
                  New bin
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
        query={rows}
        rowHref={(bin) => binPaths.view(bin.id)}
        searchPlaceholder="Search code or name…"
        filters={
          <UrlFilterCombobox
            urlFilters={urlFilters}
            name="warehouseId"
            source={warehouseApi.options}
            placeholder="All warehouses"
          />
        }
        emptyMessage="No bins yet."
      />
    </div>
  );
}
