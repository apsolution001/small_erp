import { DOCUMENT_STATUSES, PAYMENT_MODES, type Payment } from '@erp/shared';
import { Link } from 'react-router';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { formatAmount, formatDate } from '@/components/document/document-format';
import { POSTABLE_STATUS_KINDS } from '@/components/document/document-status';
import { DocumentActions } from '@/components/document/DocumentActions';
import { DocumentStatusBadge } from '@/components/document/DocumentStatusBadge';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { formatDateTime } from '@/core/page/format';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { Can } from '@/core/permissions/Can';
import { purchaseBillPaths } from '@/modules/purchase/bill/bill.api';
import { paymentApi, paymentPaths } from './payment.api';

const LINK_CLASS = 'underline underline-offset-4';

/**
 * `/accounts/payments/:id`: one payment with its amounts, the bills (and opening balance) it
 * settles, and the life-cycle actions per permission.
 */
export function PaymentViewPage() {
  const id = useRecordId();
  const query = paymentApi.useRecord(id);
  const remove = paymentApi.useDelete(id ?? '');
  const post = paymentApi.usePost(id ?? '');
  const cancel = paymentApi.useCancel(id ?? '');

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={paymentPaths.list}
        backLabel="All payments"
      />
    );
  }
  const payment = query.data;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={payment.number ?? 'Draft payment'}
        description={payment.supplier.name}
        badges={
          <DocumentStatusBadge
            status={payment.status}
            labels={DOCUMENT_STATUSES}
            kinds={POSTABLE_STATUS_KINDS}
          />
        }
        actions={
          <DocumentActions
            screen="accounts.payment"
            kind={POSTABLE_STATUS_KINDS[payment.status]}
            entity="payment"
            number={payment.number}
            editTo={paymentPaths.edit(payment.id)}
            listTo={paymentPaths.list}
            onDelete={() => remove.mutateAsync()}
            onPost={() => post.mutateAsync()}
            onCancel={() => cancel.mutateAsync()}
            postEffect="The bills it settles are marked paid by these amounts."
            cancelEffect="The bills it settled become unpaid by those amounts again."
          />
        }
      />
      <Card>
        <CardContent>
          <DetailList>
            <DetailItem label="Supplier">{`${payment.supplier.code} — ${payment.supplier.name}`}</DetailItem>
            <DetailItem label="Number">{payment.number ?? 'Given when posted'}</DetailItem>
            <DetailItem label="Date">{formatDate(payment.documentDate)}</DetailItem>
            <DetailItem label="Paid by">{PAYMENT_MODES[payment.mode]}</DetailItem>
            <DetailItem label="Reference no.">{payment.referenceNo}</DetailItem>
            <DetailItem label="Reference date">{formatDate(payment.referenceDate)}</DetailItem>
            <DetailItem label="Amount paid">{formatAmount(payment.amount)}</DetailItem>
            <DetailItem label="TDS deducted">{formatAmount(payment.tdsAmount)}</DetailItem>
            <DetailItem label="Settles">{formatAmount(payment.allocatedTotal)}</DetailItem>
            <DetailItem label="On account">{formatAmount(payment.onAccountAmount)}</DetailItem>
            <DetailItem label="Notes">{payment.notes}</DetailItem>
            <DetailItem label="Created">{formatDateTime(payment.createdAt)}</DetailItem>
            {payment.postedAt !== null && (
              <DetailItem label="Posted">{formatDateTime(payment.postedAt)}</DetailItem>
            )}
            {payment.cancelledAt !== null && (
              <DetailItem label="Cancelled">{formatDateTime(payment.cancelledAt)}</DetailItem>
            )}
          </DetailList>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Bills settled</CardTitle>
        </CardHeader>
        <CardContent>
          <PaymentAllocationLines payment={payment} />
        </CardContent>
      </Card>
    </div>
  );
}

function PaymentAllocationLines({ payment }: { payment: Payment }) {
  if (payment.allocations.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No bills: the whole payment is on account with the supplier.
      </p>
    );
  }
  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Bill</TableHead>
            <TableHead>Supplier bill no.</TableHead>
            <TableHead>Date</TableHead>
            <TableHead>Due date</TableHead>
            <TableHead className="text-right">Bill total</TableHead>
            <TableHead className="text-right">Settled</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {payment.allocations.map((line) => (
            <TableRow key={line.id}>
              <TableCell>
                {line.bill === null ? (
                  'Opening balance'
                ) : (
                  <Can permission="purchase.bill.view" fallback={line.bill.number}>
                    <Link className={LINK_CLASS} to={purchaseBillPaths.view(line.bill.id)}>
                      {line.bill.number}
                    </Link>
                  </Can>
                )}
              </TableCell>
              <TableCell>{line.bill?.supplierBillNo}</TableCell>
              <TableCell>{formatDate(line.bill?.documentDate)}</TableCell>
              <TableCell>{formatDate(line.bill?.dueDate)}</TableCell>
              <TableCell className="text-right">
                {line.bill === null ? '' : formatAmount(line.bill.grandTotal)}
              </TableCell>
              <TableCell className="text-right">{formatAmount(line.amount)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
