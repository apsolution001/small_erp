import { DOCUMENT_STATUSES, type PurchaseReturn } from '@erp/shared';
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
import { formatDate } from '@/components/document/document-format';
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
import { goodsReceiptPaths } from '../receipt/receipt.api';
import { purchaseReturnApi, purchaseReturnPaths } from './return.api';

/**
 * `/purchase/returns/:id`: one return with its GRN (a link when the user may open it), supplier,
 * warehouse and lines, and the life-cycle actions per permission. Posting takes the stock out of
 * the warehouse; a shortage is listed by the post dialog (`DocumentActions`).
 */
export function PurchaseReturnViewPage() {
  const id = useRecordId();
  const query = purchaseReturnApi.useRecord(id);
  const remove = purchaseReturnApi.useDelete(id ?? '');
  const post = purchaseReturnApi.usePost(id ?? '');
  const cancel = purchaseReturnApi.useCancel(id ?? '');

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={purchaseReturnPaths.list}
        backLabel="All purchase returns"
      />
    );
  }
  const purchaseReturn = query.data;
  const { goodsReceipt, warehouse } = purchaseReturn;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={purchaseReturn.number ?? 'Draft purchase return'}
        description={purchaseReturn.supplier.name}
        badges={
          <DocumentStatusBadge
            status={purchaseReturn.status}
            labels={DOCUMENT_STATUSES}
            kinds={POSTABLE_STATUS_KINDS}
          />
        }
        actions={
          <DocumentActions
            screen="purchase.return"
            kind={POSTABLE_STATUS_KINDS[purchaseReturn.status]}
            entity="purchase return"
            number={purchaseReturn.number}
            editTo={purchaseReturnPaths.edit(purchaseReturn.id)}
            listTo={purchaseReturnPaths.list}
            onDelete={() => remove.mutateAsync()}
            onPost={() => post.mutateAsync()}
            onCancel={() => cancel.mutateAsync()}
            postEffect={`Stock will go out of ${warehouse.name}.`}
            cancelEffect={`The returned quantities are added back to stock in ${warehouse.name}.`}
          />
        }
      />
      <Card>
        <CardContent>
          <DetailList>
            <DetailItem label="Supplier">{`${purchaseReturn.supplier.code} — ${purchaseReturn.supplier.name}`}</DetailItem>
            <DetailItem label="Number">{purchaseReturn.number ?? 'Given when posted'}</DetailItem>
            <DetailItem label="Date">{formatDate(purchaseReturn.documentDate)}</DetailItem>
            <DetailItem label="Goods receipt">
              <Can permission="purchase.receipt.view" fallback={goodsReceipt.number}>
                <Link
                  className="underline underline-offset-4"
                  to={goodsReceiptPaths.view(goodsReceipt.id)}
                >
                  {goodsReceipt.number}
                </Link>
              </Can>
            </DetailItem>
            <DetailItem label="Warehouse">{`${warehouse.code} — ${warehouse.name}`}</DetailItem>
            <DetailItem label="Reason">{purchaseReturn.reason}</DetailItem>
            <DetailItem label="Notes">{purchaseReturn.notes}</DetailItem>
            <DetailItem label="Created">{formatDateTime(purchaseReturn.createdAt)}</DetailItem>
            {purchaseReturn.postedAt !== null && (
              <DetailItem label="Posted">{formatDateTime(purchaseReturn.postedAt)}</DetailItem>
            )}
            {purchaseReturn.cancelledAt !== null && (
              <DetailItem label="Cancelled">
                {formatDateTime(purchaseReturn.cancelledAt)}
              </DetailItem>
            )}
          </DetailList>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Lines</CardTitle>
        </CardHeader>
        <CardContent>
          <PurchaseReturnLines purchaseReturn={purchaseReturn} />
        </CardContent>
      </Card>
    </div>
  );
}

function PurchaseReturnLines({ purchaseReturn }: { purchaseReturn: PurchaseReturn }) {
  const showBin = purchaseReturn.lines.some((line) => line.bin !== null);
  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>#</TableHead>
            <TableHead>Item</TableHead>
            {showBin && <TableHead>Bin</TableHead>}
            <TableHead className="text-right">Returned</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {purchaseReturn.lines.map((line) => (
            <TableRow key={line.id}>
              <TableCell>{line.lineNo}</TableCell>
              <TableCell>{`${line.item.code} — ${line.item.name}`}</TableCell>
              {showBin && <TableCell>{line.bin?.code ?? ''}</TableCell>}
              <TableCell className="text-right">
                <EnteredQuantity line={line} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
