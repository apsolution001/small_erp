import { DOCUMENT_STATUSES } from '@erp/shared';
import { Download, Plus } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import { DataTable } from '@/components/data-table/DataTable';
import { formatDate } from '@/components/document/document-format';
import { POSTABLE_STATUS_KINDS } from '@/components/document/document-status';
import {
  DateRangeFilter,
  DocumentStatusFilter,
  UrlFilterCombobox,
} from '@/components/document/DocumentListFilters';
import { DocumentStatusBadge } from '@/components/document/DocumentStatusBadge';
import { useDocumentList } from '@/components/document/use-document-list';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { Can } from '@/core/permissions/Can';
import { customerApi } from '@/modules/masters/customer/customer.api';
import {
  SALES_RETURN_LIST,
  SALES_RETURN_URL_FILTERS,
  salesReturnApi,
  salesReturnPaths,
  type SalesReturnRow,
} from './sales-return.api';

const column = dataTableColumnHelper<SalesReturnRow>();
// Column ids are the server's sort names (number, documentDate).
const COLUMNS = column.columns([
  column.accessor('number', {
    header: 'Number',
    cell: (info) => info.getValue() ?? 'Draft',
  }),
  column.accessor('documentDate', {
    header: 'Date',
    cell: (info) => formatDate(info.getValue()),
  }),
  column.accessor((row) => row.customer.name, { id: 'customer', header: 'Customer' }),
  column.accessor((row) => row.deliveryChallan.number, {
    id: 'deliveryChallan',
    header: 'Challan no.',
  }),
  column.accessor((row) => row.warehouse.name, { id: 'warehouse', header: 'Warehouse' }),
  column.accessor('status', {
    header: 'Status',
    cell: (info) => (
      <DocumentStatusBadge
        status={info.getValue()}
        labels={DOCUMENT_STATUSES}
        kinds={POSTABLE_STATUS_KINDS}
      />
    ),
  }),
]);

/**
 * `/sales/returns`: goods taken back from customers, filtered by status, customer and date
 * (`?deliveryChallanId=` narrows it to one challan, as linked from a challan).
 */
export function SalesReturnListPage() {
  const { list, urlFilters, query, exportQuery } = useDocumentList(
    SALES_RETURN_LIST,
    SALES_RETURN_URL_FILTERS,
  );
  const rows = salesReturnApi.useList(query);
  const exportExcel = salesReturnApi.useExport();

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Sales returns"
        description="Goods taken back from customers against a delivery challan."
        actions={
          <>
            <Can permission="sales.return.export">
              <Button
                variant="outline"
                disabled={exportExcel.isPending}
                onClick={() => {
                  exportExcel.mutate(exportQuery);
                }}
              >
                <Download />
                {exportExcel.isPending ? 'Exporting…' : 'Export Excel'}
              </Button>
            </Can>
            <Can permission="sales.return.create">
              <Button asChild>
                <Link to={salesReturnPaths.create}>
                  <Plus />
                  New sales return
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
        rowHref={(row) => salesReturnPaths.view(row.id)}
        searchPlaceholder="Search sales returns…"
        filters={
          <>
            <DocumentStatusFilter list={list} labels={DOCUMENT_STATUSES} />
            <UrlFilterCombobox
              urlFilters={urlFilters}
              name="customerId"
              source={customerApi.options}
              placeholder="All customers"
            />
            <DateRangeFilter urlFilters={urlFilters} />
          </>
        }
        hideStatusFilter
        emptyMessage="No sales returns yet."
      />
    </div>
  );
}
