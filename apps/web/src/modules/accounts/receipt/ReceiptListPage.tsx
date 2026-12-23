import { DOCUMENT_STATUSES, PAYMENT_MODES } from '@erp/shared';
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
import { recordOptions } from '@/core/forms/select-options';
import { serverFormErrors } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { Can } from '@/core/permissions/Can';
import { customerApi } from '@/modules/masters/customer/customer.api';
import { ListFilterSelect } from '@/modules/crm/lead/ListFilterSelect';
import {
  RECEIPT_LIST,
  RECEIPT_URL_FILTERS,
  receiptApi,
  receiptPaths,
  type ReceiptRow,
} from './receipt.api';

const MODE_OPTIONS = recordOptions(PAYMENT_MODES);

const column = dataTableColumnHelper<ReceiptRow>();
// Column ids are the server's sort names (number, documentDate, amount).
const COLUMNS = column.columns([
  column.accessor('number', {
    header: 'Number',
    cell: (info) => info.getValue() ?? 'Draft',
  }),
  column.accessor('documentDate', {
    header: 'Date',
    cell: (info) => formatDate(info.getValue()),
  }),
  column.accessor((receipt) => receipt.customer.name, { id: 'customer', header: 'Customer' }),
  column.accessor('mode', {
    header: 'Received by',
    cell: (info) => PAYMENT_MODES[info.getValue()],
  }),
  column.accessor('referenceNo', { header: 'Reference' }),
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
  column.accessor('amount', {
    header: 'Amount',
    cell: (info) => formatAmount(info.getValue()),
    meta: { align: 'end' },
  }),
  column.accessor('tdsAmount', {
    header: 'TDS',
    cell: (info) => formatAmount(info.getValue()),
    meta: { align: 'end' },
  }),
  column.accessor('onAccountAmount', {
    header: 'On account',
    cell: (info) => formatAmount(info.getValue()),
    meta: { align: 'end' },
  }),
]);

/** `/accounts/receipts`: money received from customers, filtered by status, mode, customer, date. */
export function ReceiptListPage() {
  const { list, urlFilters, query, exportQuery } = useDocumentList(
    RECEIPT_LIST,
    RECEIPT_URL_FILTERS,
  );
  const rows = receiptApi.useList(query);
  const exportExcel = receiptApi.useExport();

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Receipts"
        description="Money received from customers, and the invoices each receipt settles."
        actions={
          <>
            <Can permission="accounts.receipt.export">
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
            <Can permission="accounts.receipt.create">
              <Button asChild>
                <Link to={receiptPaths.create}>
                  <Plus />
                  New receipt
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
        rowHref={(receipt) => receiptPaths.view(receipt.id)}
        searchPlaceholder="Search receipts…"
        filters={
          <>
            <DocumentStatusFilter list={list} labels={DOCUMENT_STATUSES} />
            <ListFilterSelect
              list={list}
              name="mode"
              label="Received by"
              allLabel="All modes"
              options={MODE_OPTIONS}
            />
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
        emptyMessage="No receipts yet."
      />
    </div>
  );
}
