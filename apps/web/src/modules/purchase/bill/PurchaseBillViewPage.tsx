import { DOCUMENT_STATUSES, type PurchaseBill } from '@erp/shared';
import { Fragment } from 'react';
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
import { DocumentTotals } from '@/components/document/DocumentTotals';
import { EnteredQuantity, EnteredRate } from '@/components/document/EnteredQuantity';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { formatDateTime } from '@/core/page/format';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { Can } from '@/core/permissions/Can';
import { purchaseOrderPaths } from '../order/order.api';
import { goodsReceiptPaths } from '../receipt/receipt.api';
import { purchaseBillApi, purchaseBillPaths } from './bill.api';
import { PaymentStatusBadge } from '@/components/document/PaymentStatusBadge';

const LINK_CLASS = 'underline underline-offset-4';

/**
 * `/purchase/bills/:id`: one bill with its PO and GRNs (links when the user may open them), its
 * lines, the server's totals and the life-cycle actions per permission.
 */
export function PurchaseBillViewPage() {
  const id = useRecordId();
  const query = purchaseBillApi.useRecord(id);
  const remove = purchaseBillApi.useDelete(id ?? '');
  const post = purchaseBillApi.usePost(id ?? '');
  const cancel = purchaseBillApi.useCancel(id ?? '');

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={purchaseBillPaths.list}
        backLabel="All purchase bills"
      />
    );
  }
  const bill = query.data;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={bill.number ?? 'Draft purchase bill'}
        description={bill.supplier.name}
        badges={
          <DocumentStatusBadge
            status={bill.status}
            labels={DOCUMENT_STATUSES}
            kinds={POSTABLE_STATUS_KINDS}
          />
        }
        actions={
          <DocumentActions
            screen="purchase.bill"
            kind={POSTABLE_STATUS_KINDS[bill.status]}
            entity="purchase bill"
            number={bill.number}
            editTo={purchaseBillPaths.edit(bill.id)}
            listTo={purchaseBillPaths.list}
            onDelete={() => remove.mutateAsync()}
            onPost={() => post.mutateAsync()}
            onCancel={() => cancel.mutateAsync()}
            postEffect="It moves no stock (the goods came in on their goods receipts)."
            cancelEffect="Its GRN quantities can then be billed again. A bill settled by a payment can't be cancelled until that payment is cancelled."
          />
        }
      />
      <Card>
        <CardContent>
          <DetailList>
            <DetailItem label="Supplier">{`${bill.supplier.code} — ${bill.supplier.name}`}</DetailItem>
            <DetailItem label="Number">{bill.number ?? 'Given when posted'}</DetailItem>
            <DetailItem label="Date">{formatDate(bill.documentDate)}</DetailItem>
            <DetailItem label="Supplier bill no.">{bill.supplierBillNo}</DetailItem>
            <DetailItem label="Supplier bill date">{formatDate(bill.supplierBillDate)}</DetailItem>
            <DetailItem label="Due date">{formatDate(bill.dueDate)}</DetailItem>
            <DetailItem label="Payment term">{bill.paymentTerm?.name}</DetailItem>
            {bill.status === 'POSTED' && (
              <>
                <DetailItem label="Payment">
                  <PaymentStatusBadge status={bill.paymentStatus} />
                </DetailItem>
                <DetailItem label="Paid">{formatAmount(bill.paidAmount)}</DetailItem>
                <DetailItem label="Balance">{formatAmount(bill.balance)}</DetailItem>
              </>
            )}
            <DetailItem label="Purchase order">
              {bill.purchaseOrder !== null && (
                <Can permission="purchase.order.view" fallback={bill.purchaseOrder.number}>
                  <Link className={LINK_CLASS} to={purchaseOrderPaths.view(bill.purchaseOrder.id)}>
                    {bill.purchaseOrder.number}
                  </Link>
                </Can>
              )}
            </DetailItem>
            <DetailItem label="Goods receipts">
              <BillReceiptLinks receipts={bill.goodsReceipts} />
            </DetailItem>
            <DetailItem label="Notes">{bill.notes}</DetailItem>
            <DetailItem label="Created">{formatDateTime(bill.createdAt)}</DetailItem>
            {bill.postedAt !== null && (
              <DetailItem label="Posted">{formatDateTime(bill.postedAt)}</DetailItem>
            )}
            {bill.cancelledAt !== null && (
              <DetailItem label="Cancelled">{formatDateTime(bill.cancelledAt)}</DetailItem>
            )}
          </DetailList>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Lines</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <PurchaseBillLines bill={bill} />
          <DocumentTotals totals={bill} taxMode={bill.taxMode} />
        </CardContent>
      </Card>
    </div>
  );
}

/** The bill's GRN numbers, comma-separated; links when the user may open goods receipts. */
function BillReceiptLinks({ receipts }: { receipts: PurchaseBill['goodsReceipts'] }) {
  if (receipts.length === 0) return null;
  return (
    <Can
      permission="purchase.receipt.view"
      fallback={receipts.map((receipt) => receipt.number).join(', ')}
    >
      {receipts.map((receipt, index) => (
        <Fragment key={receipt.id}>
          {index > 0 && ', '}
          <Link className={LINK_CLASS} to={goodsReceiptPaths.view(receipt.id)}>
            {receipt.number}
          </Link>
        </Fragment>
      ))}
    </Can>
  );
}

function PurchaseBillLines({ bill }: { bill: PurchaseBill }) {
  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>#</TableHead>
            <TableHead>Item</TableHead>
            <TableHead className="text-right">Quantity</TableHead>
            <TableHead className="text-right">Rate</TableHead>
            <TableHead className="text-right">Discount %</TableHead>
            <TableHead className="text-right">GST %</TableHead>
            <TableHead className="text-right">Taxable</TableHead>
            <TableHead className="text-right">Amount incl. GST</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {bill.lines.map((line) => (
            <TableRow key={line.id}>
              <TableCell>{line.lineNo}</TableCell>
              <TableCell>{`${line.item.code} — ${line.item.name}`}</TableCell>
              <TableCell className="text-right">
                <EnteredQuantity line={line} />
              </TableCell>
              <TableCell className="text-right">
                <EnteredRate line={line} />
              </TableCell>
              <TableCell className="text-right">{line.discountPct}</TableCell>
              <TableCell className="text-right">{`${String(line.gstRate)}%`}</TableCell>
              <TableCell className="text-right">{formatAmount(line.taxableAmount)}</TableCell>
              <TableCell className="text-right">{formatAmount(line.lineTotal)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
