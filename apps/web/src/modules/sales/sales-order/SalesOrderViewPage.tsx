import { SALES_ORDER_STATUSES, type SalesOrder } from '@erp/shared';
import { Truck } from 'lucide-react';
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
import { savedDiscountTotals } from '@/components/document/document-line-units';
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
import { quotationPaths } from '../quotation/quotation.api';
import { useSalesPosting } from '../use-sales-posting';
import {
  canDeliverAgainst,
  createChallanFromOrderPath,
  SALES_ORDER_STATUS_KINDS,
  salesOrderApi,
  salesOrderPaths,
} from './sales-order.api';

/**
 * `/sales/orders/:id`: one sales order with its lines (ordered, delivered, pending), the server's
 * totals, the life-cycle actions per permission, and "Create delivery challan" while there is
 * something to deliver.
 */
export function SalesOrderViewPage() {
  const id = useRecordId();
  const query = salesOrderApi.useRecord(id);
  const remove = salesOrderApi.useDelete(id ?? '');
  const post = salesOrderApi.usePost(id ?? '');
  const cancel = salesOrderApi.useCancel(id ?? '');
  const { salesOrderPostingRequired } = useSalesPosting();

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={salesOrderPaths.list}
        backLabel="All sales orders"
      />
    );
  }
  const order = query.data;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={order.number ?? 'Draft sales order'}
        description={order.customer.name}
        badges={
          <DocumentStatusBadge
            status={order.status}
            labels={SALES_ORDER_STATUSES}
            kinds={SALES_ORDER_STATUS_KINDS}
          />
        }
        actions={
          <>
            {canDeliverAgainst(order.status) && (
              <Can permission="sales.deliveryChallan.create">
                <Button variant="outline" asChild>
                  <Link to={createChallanFromOrderPath(order.id)}>
                    <Truck />
                    Create delivery challan
                  </Link>
                </Button>
              </Can>
            )}
            <DocumentActions
              screen="sales.order"
              kind={SALES_ORDER_STATUS_KINDS[order.status]}
              entity="sales order"
              number={order.number}
              editTo={salesOrderPaths.edit(order.id)}
              listTo={salesOrderPaths.list}
              onDelete={() => remove.mutateAsync()}
              onPost={() => post.mutateAsync()}
              onCancel={() => cancel.mutateAsync()}
              postEffect="Goods can then be delivered against it."
              editPosted={order.editable}
              postedEditNote={
                salesOrderPostingRequired
                  ? undefined
                  : 'You can still edit it until a delivery challan or sales invoice uses it.'
              }
            />
          </>
        }
      />
      <SalesOrderDetails order={order} />
      <Card>
        <CardHeader>
          <CardTitle>Lines</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <SalesOrderLines order={order} />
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

function SalesOrderDetails({ order }: { order: SalesOrder }) {
  return (
    <Card>
      <CardContent>
        <DetailList>
          <DetailItem label="Customer">{`${order.customer.code} — ${order.customer.name}`}</DetailItem>
          <DetailItem label="Number">{order.number ?? 'Given when posted'}</DetailItem>
          <DetailItem label="Date">{formatDate(order.documentDate)}</DetailItem>
          <DetailItem label="Quotation">
            {order.quotation !== null && (
              <Can permission="sales.quotation.view" fallback={order.quotation.number}>
                <Link
                  className="underline underline-offset-4"
                  to={quotationPaths.view(order.quotation.id)}
                >
                  {order.quotation.number}
                </Link>
              </Can>
            )}
          </DetailItem>
          <DetailItem label="Customer PO no.">{order.customerPoNo}</DetailItem>
          <DetailItem label="Customer PO date">{formatDate(order.customerPoDate)}</DetailItem>
          <DetailItem label="Expected delivery">
            {formatDate(order.expectedDeliveryDate)}
          </DetailItem>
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
  );
}

function SalesOrderLines({ order }: { order: SalesOrder }) {
  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>#</TableHead>
            <TableHead>Item</TableHead>
            <TableHead className="text-right">Ordered</TableHead>
            <TableHead className="text-right">Delivered</TableHead>
            <TableHead className="text-right">On draft challans</TableHead>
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
                <TableCell className="text-right">{qty(line.deliveredQty)}</TableCell>
                <TableCell className="text-right">{qty(line.onDraftQty)}</TableCell>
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
