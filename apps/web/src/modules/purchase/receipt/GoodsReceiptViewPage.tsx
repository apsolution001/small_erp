import { DOCUMENT_STATUSES, type GoodsReceipt } from '@erp/shared';
import { Undo2 } from 'lucide-react';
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
import { formatDate, formatQuantity } from '@/components/document/document-format';
import { POSTABLE_STATUS_KINDS } from '@/components/document/document-status';
import { DocumentActions } from '@/components/document/DocumentActions';
import { DocumentStatusBadge } from '@/components/document/DocumentStatusBadge';
import { EnteredQuantity } from '@/components/document/EnteredQuantity';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { formatDateTime } from '@/core/page/format';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { Can } from '@/core/permissions/Can';
import { purchaseOrderPaths } from '../order/order.api';
import { goodsReceiptApi, goodsReceiptPaths, newReturnPath } from './receipt.api';

/**
 * `/purchase/receipts/:id`: one GRN with its lines (received, returned), the life-cycle actions
 * per permission, and "Return goods" once posted.
 */
export function GoodsReceiptViewPage() {
  const id = useRecordId();
  const query = goodsReceiptApi.useRecord(id);
  const remove = goodsReceiptApi.useDelete(id ?? '');
  const post = goodsReceiptApi.usePost(id ?? '');
  const cancel = goodsReceiptApi.useCancel(id ?? '');

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={goodsReceiptPaths.list}
        backLabel="All goods receipts"
      />
    );
  }
  const receipt = query.data;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={receipt.number ?? 'Draft goods receipt'}
        description={receipt.supplier.name}
        badges={
          <DocumentStatusBadge
            status={receipt.status}
            labels={DOCUMENT_STATUSES}
            kinds={POSTABLE_STATUS_KINDS}
          />
        }
        actions={
          <>
            {receipt.status === 'POSTED' && (
              <Can permission="purchase.return.create">
                <Button variant="outline" asChild>
                  <Link to={newReturnPath(receipt.id)}>
                    <Undo2 />
                    Return goods
                  </Link>
                </Button>
              </Can>
            )}
            <DocumentActions
              screen="purchase.receipt"
              kind={POSTABLE_STATUS_KINDS[receipt.status]}
              entity="goods receipt"
              number={receipt.number}
              editTo={goodsReceiptPaths.edit(receipt.id)}
              listTo={goodsReceiptPaths.list}
              onDelete={() => remove.mutateAsync()}
              onPost={() => post.mutateAsync()}
              onCancel={() => cancel.mutateAsync()}
              postEffect={`The quantities are added to stock in ${receipt.warehouse.name}.`}
              cancelEffect="The quantities it added are taken out of stock again; this is refused if that stock is no longer there."
            />
          </>
        }
      />
      <Card>
        <CardContent>
          <DetailList>
            <DetailItem label="Supplier">{`${receipt.supplier.code} — ${receipt.supplier.name}`}</DetailItem>
            <DetailItem label="Number">{receipt.number ?? 'Given when posted'}</DetailItem>
            <DetailItem label="Date">{formatDate(receipt.documentDate)}</DetailItem>
            <DetailItem label="Purchase order">
              {receipt.purchaseOrder !== null && (
                <Can permission="purchase.order.view" fallback={receipt.purchaseOrder.number}>
                  <Link
                    className="underline underline-offset-4"
                    to={purchaseOrderPaths.view(receipt.purchaseOrder.id)}
                  >
                    {receipt.purchaseOrder.number}
                  </Link>
                </Can>
              )}
            </DetailItem>
            <DetailItem label="Warehouse">{`${receipt.warehouse.code} — ${receipt.warehouse.name}`}</DetailItem>
            <DetailItem label="Supplier document no.">{receipt.supplierDocNo}</DetailItem>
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
          <CardTitle>Lines</CardTitle>
        </CardHeader>
        <CardContent>
          <GoodsReceiptLines receipt={receipt} />
        </CardContent>
      </Card>
    </div>
  );
}

function GoodsReceiptLines({ receipt }: { receipt: GoodsReceipt }) {
  const showBin = receipt.lines.some((line) => line.bin !== null);
  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>#</TableHead>
            <TableHead>Item</TableHead>
            {showBin && <TableHead>Bin</TableHead>}
            <TableHead className="text-right">Received</TableHead>
            <TableHead className="text-right">Returned</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {receipt.lines.map((line) => {
            const qty = (value: string) =>
              `${formatQuantity(value, line.item.uomDecimals)} ${line.item.uomCode}`;
            return (
              <TableRow key={line.id}>
                <TableCell>{line.lineNo}</TableCell>
                <TableCell>{`${line.item.code} — ${line.item.name}`}</TableCell>
                {showBin && <TableCell>{line.bin?.code ?? ''}</TableCell>}
                <TableCell className="text-right">
                  <EnteredQuantity line={line} />
                </TableCell>
                <TableCell className="text-right">{qty(line.returnedQty)}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
