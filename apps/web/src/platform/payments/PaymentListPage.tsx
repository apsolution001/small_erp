import {
  SUBSCRIPTION_PAYMENT_KINDS,
  SUBSCRIPTION_PAYMENT_MODES,
  SUBSCRIPTION_PAYMENT_SOURCES,
  SUBSCRIPTION_PAYMENT_STATUSES,
  type PlatformPaymentRow,
} from '@erp/shared';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import { DataTable } from '@/components/data-table/DataTable';
import { formatAmount, formatDate } from '@/components/document/document-format';
import { DateRangeFilter, DocumentStatusFilter } from '@/components/document/DocumentListFilters';
import { useDocumentList } from '@/components/document/use-document-list';
import { recordOptions } from '@/core/forms/select-options';
import { PageHeader } from '@/core/page/PageHeader';
import { ListFilterSelect } from '@/modules/crm/lead/ListFilterSelect';
import { ExportExcelButton } from '../components/ExportExcelButton';
import { SubscriptionPaymentStatusBadge } from '../components/PaymentStatusBadge';
import { ReceiptPdfButton } from '../components/ReceiptPdfButton';
import { PLATFORM_PATHS } from '../platform-paths';
import { formatGst } from '../platform-format';
import { PAYMENT_LIST, PAYMENT_URL_FILTERS, usePlatformPayments } from './payments.api';

const MODE_OPTIONS = recordOptions(SUBSCRIPTION_PAYMENT_MODES);
const KIND_OPTIONS = recordOptions(SUBSCRIPTION_PAYMENT_KINDS);

const column = dataTableColumnHelper<PlatformPaymentRow>();
// Column ids are the server's sort names (number, receivedOn, amount).
const COLUMNS = column.columns([
  column.accessor('number', { header: 'Number' }),
  column.accessor('receivedOn', {
    header: 'Received on',
    cell: (info) => formatDate(info.getValue()),
  }),
  column.accessor((payment) => payment.organization.name, {
    id: 'organization',
    header: 'Organization',
  }),
  column.accessor('kind', {
    header: 'For',
    cell: (info) => SUBSCRIPTION_PAYMENT_KINDS[info.getValue()],
  }),
  column.accessor('seats', { header: 'Seats', meta: { align: 'end' } }),
  column.accessor((payment) => payment.periodFrom, {
    id: 'period',
    header: 'Period',
    cell: (info) =>
      `${formatDate(info.row.original.periodFrom)} – ${formatDate(info.row.original.periodTo)}`,
  }),
  column.accessor('mode', {
    header: 'Mode',
    cell: (info) => SUBSCRIPTION_PAYMENT_MODES[info.getValue()],
  }),
  column.accessor('source', {
    header: 'Source',
    cell: (info) => SUBSCRIPTION_PAYMENT_SOURCES[info.getValue()],
  }),
  column.accessor('reference', { header: 'Reference' }),
  column.accessor('status', {
    header: 'Status',
    cell: (info) => <SubscriptionPaymentStatusBadge status={info.getValue()} />,
  }),
  column.accessor('gstAmount', {
    header: 'GST',
    cell: (info) => formatGst(info.getValue()),
    meta: { align: 'end' },
  }),
  column.accessor('amount', {
    header: 'Amount',
    cell: (info) => formatAmount(info.getValue()),
    meta: { align: 'end' },
  }),
  column.display({
    id: 'receipt',
    header: 'Receipt',
    cell: (info) => (
      <ReceiptPdfButton paymentId={info.row.original.id} number={info.row.original.number} />
    ),
    meta: { align: 'end' },
  }),
]);

/**
 * `/platform/payments`: subscription payments of every organization, newest first by default.
 * A row opens its organization (where a payment can be cancelled).
 */
export function PaymentListPage() {
  const { list, urlFilters, query, exportQuery } = useDocumentList(
    PAYMENT_LIST,
    PAYMENT_URL_FILTERS,
  );
  const rows = usePlatformPayments(query);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Payments"
        description="Subscription payments of every organization, with their PDF receipts."
        actions={<ExportExcelButton list="payments" query={exportQuery} />}
      />
      <DataTable
        columns={COLUMNS}
        list={list}
        query={rows}
        rowHref={(payment) => PLATFORM_PATHS.organization(payment.organization.id)}
        searchPlaceholder="Search number or organization…"
        filters={
          <>
            <DocumentStatusFilter list={list} labels={SUBSCRIPTION_PAYMENT_STATUSES} />
            <ListFilterSelect
              list={list}
              name="kind"
              label="Payment for"
              allLabel="All kinds"
              options={KIND_OPTIONS}
            />
            <ListFilterSelect
              list={list}
              name="mode"
              label="Mode"
              allLabel="All modes"
              options={MODE_OPTIONS}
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
