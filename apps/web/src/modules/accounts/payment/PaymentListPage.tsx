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
import { supplierApi } from '@/modules/masters/supplier/supplier.api';
import { ListFilterSelect } from '@/modules/crm/lead/ListFilterSelect';
import {
  PAYMENT_LIST,
  PAYMENT_URL_FILTERS,
  paymentApi,
  paymentPaths,
  type PaymentRow,
} from './payment.api';

const MODE_OPTIONS = recordOptions(PAYMENT_MODES);

const column = dataTableColumnHelper<PaymentRow>();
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
  column.accessor((payment) => payment.supplier.name, { id: 'supplier', header: 'Supplier' }),
  column.accessor('mode', {
    header: 'Paid by',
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

/** `/accounts/payments`: payments to suppliers, filtered by status, mode, supplier and date. */
export function PaymentListPage() {
  const { list, urlFilters, query, exportQuery } = useDocumentList(
    PAYMENT_LIST,
    PAYMENT_URL_FILTERS,
  );
  const rows = paymentApi.useList(query);
  const exportExcel = paymentApi.useExport();

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Payments"
        description="Money paid to suppliers, and the bills each payment settles."
        actions={
          <>
            <Can permission="accounts.payment.export">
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
            <Can permission="accounts.payment.create">
              <Button asChild>
                <Link to={paymentPaths.create}>
                  <Plus />
                  New payment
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
        rowHref={(payment) => paymentPaths.view(payment.id)}
        searchPlaceholder="Search payments…"
        filters={
          <>
            <DocumentStatusFilter list={list} labels={DOCUMENT_STATUSES} />
            <ListFilterSelect
              list={list}
              name="mode"
              label="Paid by"
              allLabel="All modes"
              options={MODE_OPTIONS}
            />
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
        emptyMessage="No payments yet."
      />
    </div>
  );
}
