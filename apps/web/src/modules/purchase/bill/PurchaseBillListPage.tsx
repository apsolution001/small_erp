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
import { useDocumentList } from '@/components/document/use-document-list';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { Can } from '@/core/permissions/Can';
import { supplierApi } from '@/modules/masters/supplier/supplier.api';
import {
  PURCHASE_BILL_LIST,
  PURCHASE_BILL_URL_FILTERS,
  purchaseBillApi,
  purchaseBillPaths,
  type PurchaseBillRow,
} from './bill.api';
import { PaymentStatusBadge } from '@/components/document/PaymentStatusBadge';

const column = dataTableColumnHelper<PurchaseBillRow>();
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
  column.accessor((bill) => bill.supplier.name, { id: 'supplier', header: 'Supplier' }),
  column.accessor('supplierBillNo', { header: 'Supplier bill no.' }),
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

/** `/purchase/bills`: suppliers' bills, filtered by status, supplier and date, sorted and paged. */
export function PurchaseBillListPage() {
  const { list, urlFilters, query, exportQuery } = useDocumentList(
    PURCHASE_BILL_LIST,
    PURCHASE_BILL_URL_FILTERS,
  );
  const rows = purchaseBillApi.useList(query);
  const exportExcel = purchaseBillApi.useExport();

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Purchase bills"
        description="Bills received from suppliers for the goods they delivered."
        actions={
          <>
            <Can permission="purchase.bill.export">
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
            <Can permission="purchase.bill.create">
              <Button asChild>
                <Link to={purchaseBillPaths.create}>
                  <Plus />
                  New purchase bill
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
        rowHref={(bill) => purchaseBillPaths.view(bill.id)}
        searchPlaceholder="Search purchase bills…"
        filters={
          <>
            <DocumentStatusFilter list={list} labels={DOCUMENT_STATUSES} />
            <UrlFilterCombobox
              urlFilters={urlFilters}
              name="supplierId"
              source={supplierApi.options}
              placeholder="All suppliers"
            />
            <DateRangeFilter urlFilters={urlFilters} />
          </>
        }
        hideStatusFilter
        emptyMessage="No purchase bills yet."
      />
    </div>
  );
}
