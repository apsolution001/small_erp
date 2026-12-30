import { DOCUMENT_STATUSES, type SalesInvoice } from '@erp/shared';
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
import { DocumentPdfButton } from '@/components/document/DocumentPdfButton';
import { DocumentStatusBadge } from '@/components/document/DocumentStatusBadge';
import { PaymentStatusBadge } from '@/components/document/PaymentStatusBadge';
import { DocumentTotals } from '@/components/document/DocumentTotals';
import { EnteredQuantity, EnteredRate } from '@/components/document/EnteredQuantity';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { formatDateTime } from '@/core/page/format';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { Can } from '@/core/permissions/Can';
import {
  SendInvoiceEmailDialog,
  SendPaymentReminderDialog,
} from '../invoice-email/SendInvoiceEmailDialog';
import { deliveryChallanPaths } from '../delivery-challan/delivery-challan.api';
import { salesOrderPaths } from '../sales-order/sales-order.api';
import { salesInvoiceApi, salesInvoicePaths, salesInvoicePdfPath } from './sales-invoice.api';

const LINK_CLASS = 'underline underline-offset-4';

/**
 * `/sales/invoices/:id`: one invoice with its sales order and challans (links when the user may
 * open them), its lines, the server's totals and the life-cycle actions per permission.
 */
export function SalesInvoiceViewPage() {
  const id = useRecordId();
  const query = salesInvoiceApi.useRecord(id);
  const remove = salesInvoiceApi.useDelete(id ?? '');
  const post = salesInvoiceApi.usePost(id ?? '');
  const cancel = salesInvoiceApi.useCancel(id ?? '');

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={salesInvoicePaths.list}
        backLabel="All sales invoices"
      />
    );
  }
  const invoice = query.data;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={invoice.number ?? 'Draft sales invoice'}
        description={invoice.customer.name}
        badges={
          <DocumentStatusBadge
            status={invoice.status}
            labels={DOCUMENT_STATUSES}
            kinds={POSTABLE_STATUS_KINDS}
          />
        }
        actions={
          <>
            <DocumentPdfButton
              path={salesInvoicePdfPath(invoice.id)}
              fileName={`${invoice.number ?? 'sales-invoice-draft'}.pdf`}
              permission="sales.invoice.print"
            />
            <SendInvoiceEmailDialog invoice={invoice} />
            <SendPaymentReminderDialog invoice={invoice} />
            <DocumentActions
              screen="sales.invoice"
              kind={POSTABLE_STATUS_KINDS[invoice.status]}
              entity="sales invoice"
              number={invoice.number}
              editTo={salesInvoicePaths.edit(invoice.id)}
              listTo={salesInvoicePaths.list}
              onDelete={() => remove.mutateAsync()}
              onPost={() => post.mutateAsync()}
              onCancel={() => cancel.mutateAsync()}
              postEffect="It moves no stock (the goods left on their delivery challans)."
              cancelEffect="Its challan quantities can then be invoiced again."
            />
          </>
        }
      />
      <Card>
        <CardContent>
          <DetailList>
            <DetailItem label="Customer">{`${invoice.customer.code} — ${invoice.customer.name}`}</DetailItem>
            <DetailItem label="Number">{invoice.number ?? 'Given when posted'}</DetailItem>
            <DetailItem label="Date">{formatDate(invoice.documentDate)}</DetailItem>
            <DetailItem label="Due date">{formatDate(invoice.dueDate)}</DetailItem>
            <DetailItem label="Payment term">{invoice.paymentTerm?.name}</DetailItem>
            {invoice.status === 'POSTED' && (
              <>
                <DetailItem label="Payment">
                  <PaymentStatusBadge status={invoice.paymentStatus} />
                </DetailItem>
                <DetailItem label="Paid">{formatAmount(invoice.paidAmount)}</DetailItem>
                <DetailItem label="Balance">{formatAmount(invoice.balance)}</DetailItem>
              </>
            )}
            <DetailItem label="Sales order">
              {invoice.salesOrder !== null && (
                <Can permission="sales.order.view" fallback={invoice.salesOrder.number}>
                  <Link className={LINK_CLASS} to={salesOrderPaths.view(invoice.salesOrder.id)}>
                    {invoice.salesOrder.number}
                  </Link>
                </Can>
              )}
            </DetailItem>
            <DetailItem label="Delivery challans">
              <ChallanLinks challans={invoice.deliveryChallans} />
            </DetailItem>
            <DetailItem label="Notes">{invoice.notes}</DetailItem>
            <DetailItem label="Created">{formatDateTime(invoice.createdAt)}</DetailItem>
            {invoice.postedAt !== null && (
              <DetailItem label="Posted">{formatDateTime(invoice.postedAt)}</DetailItem>
            )}
            {invoice.cancelledAt !== null && (
              <DetailItem label="Cancelled">{formatDateTime(invoice.cancelledAt)}</DetailItem>
            )}
          </DetailList>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Lines</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <SalesInvoiceLines invoice={invoice} />
          <DocumentTotals totals={invoice} taxMode={invoice.taxMode} />
        </CardContent>
      </Card>
    </div>
  );
}

/** The invoice's challan numbers, comma-separated; links when the user may open challans. */
function ChallanLinks({ challans }: { challans: SalesInvoice['deliveryChallans'] }) {
  if (challans.length === 0) return null;
  return (
    <Can
      permission="sales.deliveryChallan.view"
      fallback={challans.map((challan) => challan.number).join(', ')}
    >
      {challans.map((challan, index) => (
        <Fragment key={challan.id}>
          {index > 0 && ', '}
          <Link className={LINK_CLASS} to={deliveryChallanPaths.view(challan.id)}>
            {challan.number}
          </Link>
        </Fragment>
      ))}
    </Can>
  );
}

function SalesInvoiceLines({ invoice }: { invoice: SalesInvoice }) {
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
          {invoice.lines.map((line) => (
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
