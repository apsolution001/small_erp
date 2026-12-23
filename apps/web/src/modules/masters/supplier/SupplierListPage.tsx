import { Download, Plus } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import type { Supplier } from '@erp/shared';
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
import { SUPPLIER_LIST, supplierApi, supplierPaths } from './supplier.api';

const column = dataTableColumnHelper<Supplier>();
// Column ids are the server's sort names (`code`, `name`, `city`); the others are not sortable.
const COLUMNS = column.columns([
  column.accessor('code', { header: 'Code' }),
  column.accessor('name', { header: 'Name' }),
  column.accessor('primaryContact', { header: 'Primary contact' }),
  column.accessor((supplier) => supplier.address.city, { id: 'city', header: 'City' }),
  column.accessor('mobile', { header: 'Mobile' }),
  column.accessor('gstin', { header: 'GSTIN' }),
  column.accessor((supplier) => supplier.paymentTerm?.name ?? null, {
    id: 'paymentTerm',
    header: 'Payment term',
  }),
  column.accessor('isActive', {
    header: 'Status',
    cell: (info) => <ActiveBadge isActive={info.getValue()} />,
  }),
]);

/** `/masters/suppliers`: suppliers, searched, sorted and paged on the server. */
export function SupplierListPage() {
  const list = useListState(SUPPLIER_LIST);
  const query = supplierApi.useList(toListQuery(list.state));
  const exportExcel = supplierApi.useExport();

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Suppliers"
        description="Parties you buy from, with their address and payment term."
        actions={
          <>
            <Can permission="masters.supplier.export">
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
            <ImportExcelButton target="supplier" invalidate={supplierApi.keys.all} />
            <Can permission="masters.supplier.create">
              <Button asChild>
                <Link to={supplierPaths.create}>
                  <Plus />
                  New supplier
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
        rowHref={(supplier) => supplierPaths.view(supplier.id)}
        searchPlaceholder="Search suppliers…"
        emptyMessage="No suppliers yet."
      />
    </div>
  );
}
