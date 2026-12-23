import { SALES_ORDER_STATUSES } from '@erp/shared';
import { Download, Plus } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import { DataTable } from '@/components/data-table/DataTable';
import { formatAmount, formatDate } from '@/components/document/document-format';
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
  SALES_ORDER_LIST,
  SALES_ORDER_STATUS_KINDS,
  SALES_ORDER_URL_FILTERS,
  salesOrderApi,
  salesOrderPaths,
  type SalesOrderRow,
} from './sales-order.api';

const column = dataTableColumnHelper<SalesOrderRow>();
// Column ids are the server's sort names (number, documentDate, grandTotal).
const COLUMNS = column.columns([
  column.accessor('number', {
    header: 'Number',
    cell: (info) => info.getValue() ?? 'Draft',
  }),
  column.accessor('documentDate', {
    header: 'Date',
    cell: (info) => formatDate(info.getValue()),
  }),
  column.accessor((order) => order.customer.name, { id: 'customer', header: 'Customer' }),
  column.accessor('customerPoNo', {
    header: 'Customer PO no.',
    cell: (info) => info.getValue() ?? '',
  }),
  column.accessor('expectedDeliveryDate', {
    header: 'Expected delivery',
    cell: (info) => formatDate(info.getValue()),
  }),
  column.accessor('status', {
    header: 'Status',
    cell: (info) => (
      <DocumentStatusBadge
        status={info.getValue()}
        labels={SALES_ORDER_STATUSES}
        kinds={SALES_ORDER_STATUS_KINDS}
      />
    ),
  }),
  column.accessor('grandTotal', {
    header: 'Grand total',
    cell: (info) => formatAmount(info.getValue()),
    meta: { align: 'end' },
  }),
]);

/**
 * `/sales/orders`: sales orders, filtered by status, customer, quotation (a quotation's "Sales
 * orders" link, `?quotationId=`) and date, sorted and paged.
 */
export function SalesOrderListPage() {
  const { list, urlFilters, query, exportQuery } = useDocumentList(
    SALES_ORDER_LIST,
    SALES_ORDER_URL_FILTERS,
  );
  const rows = salesOrderApi.useList(query);
  const exportExcel = salesOrderApi.useExport();

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Sales orders"
        description="Orders confirmed by customers. A sales order never moves stock; delivery challans do."
        actions={
          <>
            <Can permission="sales.order.export">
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
            <Can permission="sales.order.create">
              <Button asChild>
                <Link to={salesOrderPaths.create}>
                  <Plus />
                  New sales order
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
        rowHref={(order) => salesOrderPaths.view(order.id)}
        searchPlaceholder="Search sales orders…"
        filters={
          <>
            <DocumentStatusFilter list={list} labels={SALES_ORDER_STATUSES} />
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
        emptyMessage="No sales orders yet."
      />
    </div>
  );
}
