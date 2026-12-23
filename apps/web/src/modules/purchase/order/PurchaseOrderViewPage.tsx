import { PURCHASE_ORDER_STATUSES, type PurchaseOrder } from '@erp/shared';
import { PackageCheck } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { formatAmount, formatDate, formatQuantity } from '@/components/document/document-format';
import { DocumentActions } from '@/components/document/DocumentActions';
import { DocumentPdfButton } from '@/components/document/DocumentPdfButton';
import { DocumentStatusBadge } from '@/components/document/DocumentStatusBadge';
import { savedDiscountTotals } from '@/components/document/document-line-units';
import { DocumentTotals } from '@/components/document/DocumentTotals';
import { EnteredQuantity, EnteredRate } from '@/components/document/EnteredQuantity';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { formatDateTime } from '@/core/page/format';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { Can } from '@/core/permissions/Can';
import { goodsReceiptPaths } from '../receipt/receipt.api';
import { usePurchasePosting } from '../use-purchase-posting';
import {
  canReceiveAgainst,
  PURCHASE_ORDER_STATUS_KINDS,
  purchaseOrderApi,
  purchaseOrderPaths,
  purchaseOrderPdfPath,
} from './order.api';

/**
 * `/purchase/orders/:id`: one PO with its lines (ordered, received, pending), the server's totals,
 * the life-cycle actions per permission, and "Receive goods" while there is something to receive.
 */
export function PurchaseOrderViewPage() {
  const id = useRecordId();
  const query = purchaseOrderApi.useRecord(id);
  const remove = purchaseOrderApi.useDelete(id ?? '');
  const post = purchaseOrderApi.usePost(id ?? '');
  const cancel = purchaseOrderApi.useCancel(id ?? '');
  const { purchaseOrderPostingRequired } = usePurchasePosting();

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={purchaseOrderPaths.list}
        backLabel="All purchase orders"
      />
    );
  }
  const order = query.data;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={order.number ?? 'Draft purchase order'}
        description={order.supplier.name}
        badges={
          <DocumentStatusBadge
            status={order.status}
            labels={PURCHASE_ORDER_STATUSES}
            kinds={PURCHASE_ORDER_STATUS_KINDS}
          />
        }
        actions={
          <>
            <DocumentPdfButton
              path={purchaseOrderPdfPath(order.id)}
              fileName={`${order.number ?? 'purchase-order-draft'}.pdf`}
              permission="purchase.order.print"
            />
            {order.status !== 'DRAFT' && (
              <Can permission="purchase.receipt.view">
                <Button variant="outline" asChild>
                  <Link to={goodsReceiptPaths.listForOrder(order.id)}>Goods receipts</Link>
                </Button>
              </Can>
            )}
            {canReceiveAgainst(order.status) && (
              <Can permission="purchase.receipt.create">
                <Button variant="outline" asChild>
                  <Link to={goodsReceiptPaths.createFromOrder(order.id)}>
                    <PackageCheck />
                    Receive goods
                  </Link>
                </Button>
              </Can>
            )}
            <DocumentActions
              screen="purchase.order"
              kind={PURCHASE_ORDER_STATUS_KINDS[order.status]}
              entity="purchase order"
              number={order.number}
              editTo={purchaseOrderPaths.edit(order.id)}
              listTo={purchaseOrderPaths.list}
              onDelete={() => remove.mutateAsync()}
              onPost={() => post.mutateAsync()}
              onCancel={() => cancel.mutateAsync()}
              postEffect="Goods can then be received against it."
              editPosted={order.editable}
              postedEditNote={
                purchaseOrderPostingRequired
                  ? undefined
                  : 'You can still edit it until a goods receipt or purchase bill uses it.'
              }
            />
          </>
        }
      />
      <Card>
        <CardContent>
          <DetailList>
            <DetailItem label="Supplier">{`${order.supplier.code} — ${order.supplier.name}`}</DetailItem>
            <DetailItem label="Number">{order.number ?? 'Given when posted'}</DetailItem>
            <DetailItem label="Date">{formatDate(order.documentDate)}</DetailItem>
            <DetailItem label="Expected date">{formatDate(order.expectedDate)}</DetailItem>
            <DetailItem label="Payment term">{order.paymentTerm?.name}</DetailItem>
            <DetailItem label="Notes">{order.notes}</DetailItem>
            <DetailItem label="Created">{formatDateTime(order.createdAt)}</DetailItem>
            {order.postedAt !== null && (
              <DetailItem label="Posted">{formatDateTime(order.postedAt)}</DetailItem>
            )}
            {order.cancelledAt !== null && (
              <DetailItem label="Cancelled">{formatDateTime(order.cancelledAt)}</DetailItem>
            )}
          </DetailList>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Lines</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <PurchaseOrderLines order={order} />
          <DocumentTotals
            totals={order}
            taxMode={order.taxMode}
            discount={savedDiscountTotals(order.lines)}
          />
        </CardContent>
      </Card>
    </div>
  );
}

function PurchaseOrderLines({ order }: { order: PurchaseOrder }) {
  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>#</TableHead>
            <TableHead>Item</TableHead>
            <TableHead className="text-right">Ordered</TableHead>
            <TableHead className="text-right">Received</TableHead>
            <TableHead className="text-right">Pending</TableHead>
            <TableHead className="text-right">Rate</TableHead>
            <TableHead className="text-right">Discount %</TableHead>
            <TableHead className="text-right">GST %</TableHead>
            <TableHead className="text-right">Taxable</TableHead>
            <TableHead className="text-right">Amount incl. GST</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {order.lines.map((line) => {
            const qty = (value: string) =>
              `${formatQuantity(value, line.item.uomDecimals)} ${line.item.uomCode}`;
            return (
              <TableRow key={line.id}>
                <TableCell>{line.lineNo}</TableCell>
                <TableCell>{`${line.item.code} — ${line.item.name}`}</TableCell>
                <TableCell className="text-right">
                  <EnteredQuantity line={line} />
                </TableCell>
                <TableCell className="text-right">{qty(line.receivedQty)}</TableCell>
                <TableCell className="text-right">{qty(line.pendingQty)}</TableCell>
                <TableCell className="text-right">
                  <EnteredRate line={line} />
                </TableCell>
                <TableCell className="text-right">{line.discountPct}</TableCell>
                <TableCell className="text-right">{`${String(line.gstRate)}%`}</TableCell>
                <TableCell className="text-right">{formatAmount(line.taxableAmount)}</TableCell>
                <TableCell className="text-right">{formatAmount(line.lineTotal)}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
