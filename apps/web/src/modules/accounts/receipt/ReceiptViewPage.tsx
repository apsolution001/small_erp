import { DOCUMENT_STATUSES, PAYMENT_MODES, type Receipt } from '@erp/shared';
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
import { salesInvoicePaths } from '@/modules/sales/sales-invoice/sales-invoice.api';
import { receiptApi, receiptPaths } from './receipt.api';

const LINK_CLASS = 'underline underline-offset-4';

/**
 * `/accounts/receipts/:id`: one receipt with its amounts, the invoices (and opening balance) it
 * settles, and the life-cycle actions per permission.
 */
export function ReceiptViewPage() {
  const id = useRecordId();
  const query = receiptApi.useRecord(id);
  const remove = receiptApi.useDelete(id ?? '');
  const post = receiptApi.usePost(id ?? '');
  const cancel = receiptApi.useCancel(id ?? '');

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={receiptPaths.list}
        backLabel="All receipts"
      />
    );
  }
  const receipt = query.data;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={receipt.number ?? 'Draft receipt'}
        description={receipt.customer.name}
        badges={
          <DocumentStatusBadge
            status={receipt.status}
            labels={DOCUMENT_STATUSES}
            kinds={POSTABLE_STATUS_KINDS}
          />
        }
        actions={
          <DocumentActions
            screen="accounts.receipt"
            kind={POSTABLE_STATUS_KINDS[receipt.status]}
            entity="receipt"
            number={receipt.number}
            editTo={receiptPaths.edit(receipt.id)}
            listTo={receiptPaths.list}
            onDelete={() => remove.mutateAsync()}
            onPost={() => post.mutateAsync()}
            onCancel={() => cancel.mutateAsync()}
            postEffect="The invoices it settles are marked paid by these amounts."
            cancelEffect="The invoices it settled become unpaid by those amounts again."
          />
        }
      />
      <Card>
        <CardContent>
          <DetailList>
            <DetailItem label="Customer">{`${receipt.customer.code} — ${receipt.customer.name}`}</DetailItem>
            <DetailItem label="Number">{receipt.number ?? 'Given when posted'}</DetailItem>
            <DetailItem label="Date">{formatDate(receipt.documentDate)}</DetailItem>
            <DetailItem label="Received by">{PAYMENT_MODES[receipt.mode]}</DetailItem>
            <DetailItem label="Reference no.">{receipt.referenceNo}</DetailItem>
            <DetailItem label="Reference date">{formatDate(receipt.referenceDate)}</DetailItem>
            <DetailItem label="Amount received">{formatAmount(receipt.amount)}</DetailItem>
            <DetailItem label="TDS deducted by the customer">
              {formatAmount(receipt.tdsAmount)}
            </DetailItem>
            <DetailItem label="Settles">{formatAmount(receipt.allocatedTotal)}</DetailItem>
            <DetailItem label="On account">{formatAmount(receipt.onAccountAmount)}</DetailItem>
            <DetailItem label="Notes">{receipt.notes}</DetailItem>
            <DetailItem label="Created">{formatDateTime(receipt.createdAt)}</DetailItem>
            {receipt.postedAt !== null && (
              <DetailItem label="Posted">{formatDateTime(receipt.postedAt)}</DetailItem>
            )}
            {receipt.cancelledAt !== null && (
              <DetailItem label="Cancelled">{formatDateTime(receipt.cancelledAt)}</DetailItem>
            )}
          </DetailList>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Invoices settled</CardTitle>
        </CardHeader>
        <CardContent>
          <ReceiptAllocationLines receipt={receipt} />
        </CardContent>
      </Card>
    </div>
  );
}

function ReceiptAllocationLines({ receipt }: { receipt: Receipt }) {
  if (receipt.allocations.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No invoices: the whole receipt is on account with the customer.
      </p>
    );
  }
  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Invoice</TableHead>
            <TableHead>Date</TableHead>
            <TableHead>Due date</TableHead>
            <TableHead className="text-right">Invoice total</TableHead>
            <TableHead className="text-right">Settled</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {receipt.allocations.map((line) => (
            <TableRow key={line.id}>
              <TableCell>
                {line.invoice === null ? (
                  'Opening balance'
                ) : (
                  <Can permission="sales.invoice.view" fallback={line.invoice.number}>
                    <Link className={LINK_CLASS} to={salesInvoicePaths.view(line.invoice.id)}>
                      {line.invoice.number}
                    </Link>
                  </Can>
                )}
              </TableCell>
              <TableCell>{formatDate(line.invoice?.documentDate)}</TableCell>
              <TableCell>{formatDate(line.invoice?.dueDate)}</TableCell>
              <TableCell className="text-right">
                {line.invoice === null ? '' : formatAmount(line.invoice.grandTotal)}
              </TableCell>
              <TableCell className="text-right">{formatAmount(line.amount)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
