import { DOCUMENT_STATUSES } from '@erp/shared';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatDate } from '@/components/document/document-format';
import { POSTABLE_STATUS_KINDS } from '@/components/document/document-status';
import { DocumentActions } from '@/components/document/DocumentActions';
import { DocumentStatusBadge } from '@/components/document/DocumentStatusBadge';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { formatDateTime } from '@/core/page/format';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { StockDocumentLines } from '../StockDocumentLines';
import { useStockDocumentPost } from '../use-stock-document-post';
import { stockTransferApi, stockTransferPaths } from './stock-transfer.api';

/**
 * `/inventory/stock-transfers/:id`: one stock transfer with its lines and the life-cycle actions
 * per permission. A post refused for stock shows the short items in the dialog; a post refused for
 * a line shows the message under that line.
 */
export function StockTransferViewPage() {
  const id = useRecordId();
  const query = stockTransferApi.useRecord(id);
  const remove = stockTransferApi.useDelete(id ?? '');
  const post = useStockDocumentPost(stockTransferApi.usePost(id ?? '').mutateAsync);
  const cancel = stockTransferApi.useCancel(id ?? '');

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={stockTransferPaths.list}
        backLabel="All stock transfers"
      />
    );
  }
  const transfer = query.data;
  const from = transfer.fromWarehouse.name;
  const to = transfer.toWarehouse.name;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={transfer.number ?? 'Draft stock transfer'}
        description={`${from} → ${to}`}
        badges={
          <DocumentStatusBadge
            status={transfer.status}
            labels={DOCUMENT_STATUSES}
            kinds={POSTABLE_STATUS_KINDS}
          />
        }
        actions={
          <DocumentActions
            screen="inventory.stockTransfer"
            kind={POSTABLE_STATUS_KINDS[transfer.status]}
            entity="stock transfer"
            number={transfer.number}
            editTo={stockTransferPaths.edit(transfer.id)}
            listTo={stockTransferPaths.list}
            onDelete={() => remove.mutateAsync()}
            onPost={post.post}
            onCancel={() => cancel.mutateAsync()}
            postEffect={`Every line is taken out of ${from} and added to ${to}; this is refused if ${from} holds less than a line moves.`}
            cancelEffect={`Every line goes back from ${to} to ${from}; this is refused if the stock is no longer in ${to}.`}
          />
        }
      />
      <Card>
        <CardContent>
          <DetailList>
            <DetailItem label="Number">{transfer.number ?? 'Given when posted'}</DetailItem>
            <DetailItem label="Date">{formatDate(transfer.documentDate)}</DetailItem>
            <DetailItem label="From warehouse">{`${transfer.fromWarehouse.code} — ${from}`}</DetailItem>
            <DetailItem label="To warehouse">{`${transfer.toWarehouse.code} — ${to}`}</DetailItem>
            <DetailItem label="Notes">{transfer.notes}</DetailItem>
            <DetailItem label="Created">{formatDateTime(transfer.createdAt)}</DetailItem>
            {transfer.postedAt !== null && (
              <DetailItem label="Posted">{formatDateTime(transfer.postedAt)}</DetailItem>
            )}
            {transfer.cancelledAt !== null && (
              <DetailItem label="Cancelled">{formatDateTime(transfer.cancelledAt)}</DetailItem>
            )}
          </DetailList>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Lines</CardTitle>
        </CardHeader>
        <CardContent>
          <StockDocumentLines lines={transfer.lines} lineErrors={post.lineErrors} />
        </CardContent>
      </Card>
    </div>
  );
}
