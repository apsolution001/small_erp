import { DOCUMENT_STATUSES } from '@erp/shared';
import { Download, Plus } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import { DataTable } from '@/components/data-table/DataTable';
import { formatAmount, formatDate } from '@/components/document/document-format';
import { POSTABLE_STATUS_KINDS } from '@/components/document/document-status';
import {
  DateRangeFilter,
  DocumentStatusFilter,
  UrlFilterCombobox,
} from '@/components/document/DocumentListFilters';
import { DocumentStatusBadge } from '@/components/document/DocumentStatusBadge';
import { PaymentStatusBadge } from '@/components/document/PaymentStatusBadge';
import { useDocumentList } from '@/components/document/use-document-list';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { Can } from '@/core/permissions/Can';
import { customerApi } from '@/modules/masters/customer/customer.api';
import {
  SALES_INVOICE_LIST,
  SALES_INVOICE_URL_FILTERS,
  salesInvoiceApi,
  salesInvoicePaths,
  type SalesInvoiceRow,
} from './sales-invoice.api';

const column = dataTableColumnHelper<SalesInvoiceRow>();
// Column ids are the server's sort names (number, documentDate, dueDate, grandTotal).
const COLUMNS = column.columns([
  column.accessor('number', {
    header: 'Number',
    cell: (info) => info.getValue() ?? 'Draft',
  }),
  column.accessor('documentDate', {
    header: 'Date',
    cell: (info) => formatDate(info.getValue()),
  }),
  column.accessor((invoice) => invoice.customer.name, { id: 'customer', header: 'Customer' }),
  column.accessor(
    (invoice) => invoice.deliveryChallans.map((challan) => challan.number).join(', '),
    { id: 'deliveryChallans', header: 'Delivery challans' },
  ),
  column.accessor('dueDate', {
    header: 'Due date',
    cell: (info) => formatDate(info.getValue()),
  }),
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
  column.accessor('grandTotal', {
    header: 'Grand total',
    cell: (info) => formatAmount(info.getValue()),
    meta: { align: 'end' },
  }),
  column.accessor('balance', {
    header: 'Balance',
    cell: (info) => (info.row.original.status === 'POSTED' ? formatAmount(info.getValue()) : ''),
    meta: { align: 'end' },
  }),
  column.accessor('paymentStatus', {
    header: 'Payment',
    cell: (info) =>
      info.row.original.status === 'POSTED' ? (
        <PaymentStatusBadge status={info.getValue()} />
      ) : null,
  }),
]);

/** `/sales/invoices`: invoices, filtered by status, customer and date, sorted and paged. */
export function SalesInvoiceListPage() {
  const { list, urlFilters, query, exportQuery } = useDocumentList(
    SALES_INVOICE_LIST,
    SALES_INVOICE_URL_FILTERS,
  );
  const rows = salesInvoiceApi.useList(query);
  const exportExcel = salesInvoiceApi.useExport();

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Sales invoices"
        description="Bills for goods delivered on posted challans. An invoice never moves stock."
        actions={
          <>
            <Can permission="sales.invoice.export">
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
            <Can permission="sales.invoice.create">
              <Button asChild>
                <Link to={salesInvoicePaths.create}>
                  <Plus />
                  New sales invoice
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
        rowHref={(invoice) => salesInvoicePaths.view(invoice.id)}
        searchPlaceholder="Search sales invoices…"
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
        emptyMessage="No sales invoices yet."
      />
    </div>
  );
}
