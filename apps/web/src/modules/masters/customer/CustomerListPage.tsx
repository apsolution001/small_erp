import { Download, Plus } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import type { Customer } from '@erp/shared';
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
import { CUSTOMER_LIST, customerApi, customerPaths } from './customer.api';

const column = dataTableColumnHelper<Customer>();
// Column ids are the server's sort names: `city` sorts by the billing city.
const COLUMNS = column.columns([
  column.accessor('code', { header: 'Code' }),
  column.accessor('name', { header: 'Name' }),
  column.accessor('primaryContact', { header: 'Primary contact' }),
  column.accessor((customer) => customer.billing.city, { id: 'city', header: 'City' }),
  column.accessor('mobile', { header: 'Mobile' }),
  column.accessor('gstin', { header: 'GSTIN' }),
  column.accessor((customer) => customer.paymentTerm?.name ?? null, {
    id: 'paymentTerm',
    header: 'Payment term',
  }),
  column.accessor('isActive', {
    header: 'Status',
    cell: (info) => <ActiveBadge isActive={info.getValue()} />,
  }),
]);

/** `/masters/customers`: customers, searched, sorted and paged on the server. */
export function CustomerListPage() {
  const list = useListState(CUSTOMER_LIST);
  const query = customerApi.useList(toListQuery(list.state));
  const exportExcel = customerApi.useExport();

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Customers"
        description="The parties you sell to, with their billing and shipping addresses."
        actions={
          <>
            <Can permission="masters.customer.export">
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
            <ImportExcelButton target="customer" invalidate={customerApi.keys.all} />
            <Can permission="masters.customer.create">
              <Button asChild>
                <Link to={customerPaths.create}>
                  <Plus />
                  New customer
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
        rowHref={(customer) => customerPaths.view(customer.id)}
        searchPlaceholder="Search code, name, city, GSTIN or mobile…"
        emptyMessage="No customers yet."
      />
    </div>
  );
}
