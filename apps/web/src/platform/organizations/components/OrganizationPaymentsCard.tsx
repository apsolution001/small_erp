import {
  platformPaymentListQuerySchema,
  SUBSCRIPTION_PAYMENT_KINDS,
  SUBSCRIPTION_PAYMENT_MODES,
  SUBSCRIPTION_PAYMENT_SOURCES,
  type PlatformPaymentRow,
} from '@erp/shared';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import { DataTable } from '@/components/data-table/DataTable';
import type { ListConfig } from '@/components/data-table/list-state';
import { useLocalListState } from '@/components/data-table/use-local-list-state';
import { formatAmount, formatDate } from '@/components/document/document-format';
import { toDocumentListQuery } from '@/components/document/document-list';
import { SubscriptionPaymentStatusBadge } from '../../components/PaymentStatusBadge';
import { ReasonDialog } from '../../components/ReasonDialog';
import { ReceiptPdfButton } from '../../components/ReceiptPdfButton';
import { formatGst } from '../../platform-format';
import { useCancelPayment, useOrganizationPayments } from '../organizations.api';

type PaymentSort = NonNullable<ReturnType<typeof platformPaymentListQuerySchema.parse>['sort']>;

/** Server-paged and sortable; without a sort the API returns the newest received first. */
const ORGANIZATION_PAYMENT_LIST: ListConfig<PaymentSort> = {
  sortable: platformPaymentListQuerySchema.shape.sort.unwrap().options,
};

const column = dataTableColumnHelper<PlatformPaymentRow>();
// Column ids are the server's sort names (number, receivedOn, amount).
const COLUMNS = column.columns([
  column.accessor('number', { header: 'Number' }),
  column.accessor('receivedOn', {
    header: 'Received on',
    cell: (info) => formatDate(info.getValue()),
  }),
  column.accessor('kind', {
    header: 'For',
    cell: (info) => SUBSCRIPTION_PAYMENT_KINDS[info.getValue()],
  }),
  column.accessor((payment) => payment.periodFrom, {
    id: 'period',
    header: 'Period',
    cell: (info) =>
      `${formatDate(info.row.original.periodFrom)} – ${formatDate(info.row.original.periodTo)}`,
  }),
  column.accessor('seats', { header: 'Seats', meta: { align: 'end' } }),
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
  column.accessor('cancelReason', { header: 'Cancel reason' }),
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
    id: 'actions',
    header: 'Actions',
    cell: (info) => <PaymentActions payment={info.row.original} />,
    meta: { align: 'end' },
  }),
]);

/**
 * The organization's whole payment history (paged by the server), each payment with its PDF
 * receipt and, while posted, Cancel with a reason. No refunds: cancelling only corrects a payment
 * entered by mistake, and the API allows it only for the latest payment of its kind (its refusal
 * shows in the dialog). The list state stays in the component: the page URL is the organization.
 */
export function OrganizationPaymentsCard({ organizationId }: { organizationId: string }) {
  const list = useLocalListState(ORGANIZATION_PAYMENT_LIST);
  const rows = useOrganizationPayments(organizationId, toDocumentListQuery(list.state));

  return (
    <Card>
      <CardHeader>
        <CardTitle>Payments</CardTitle>
        <CardDescription>Newest first. Every payment has a PDF receipt.</CardDescription>
      </CardHeader>
      <CardContent>
        <DataTable
          columns={COLUMNS}
          list={list}
          query={rows}
          searchPlaceholder="Search number or reference…"
          hideStatusFilter
          emptyMessage="No payments yet."
        />
      </CardContent>
    </Card>
  );
}

function PaymentActions({ payment }: { payment: PlatformPaymentRow }) {
  const cancel = useCancelPayment(payment.organization.id);
  return (
    <div className="flex justify-end gap-2">
      <ReceiptPdfButton paymentId={payment.id} number={payment.number} />
      {payment.status === 'POSTED' && (
        <ReasonDialog
          size="sm"
          texts={{
            action: 'Cancel',
            pending: 'Cancelling…',
            title: `Cancel payment ${payment.number}?`,
            description:
              'Use this only for a payment entered by mistake. Nothing is refunded; the paid period, renewal day and seats are worked out again from the payments still posted. Only the latest payment of its kind can be cancelled.',
            reasonLabel: 'Why is it cancelled?',
          }}
          onSubmit={(reason) => cancel.mutateAsync({ paymentId: payment.id, reason })}
        />
      )}
    </div>
  );
}
