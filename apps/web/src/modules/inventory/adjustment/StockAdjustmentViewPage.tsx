import { ADJUSTMENT_REASONS, DOCUMENT_STATUSES } from '@erp/shared';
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
import { stockAdjustmentApi, stockAdjustmentPaths } from './adjustment.api';

/**
 * `/inventory/adjustments/:id`: one stock adjustment with its lines (add / remove) and the
 * life-cycle actions per permission. A post refused for stock shows the short items in the dialog;
 * a post refused for a line shows the message under that line.
 */
export function StockAdjustmentViewPage() {
  const id = useRecordId();
  const query = stockAdjustmentApi.useRecord(id);
  const remove = stockAdjustmentApi.useDelete(id ?? '');
  const post = useStockDocumentPost(stockAdjustmentApi.usePost(id ?? '').mutateAsync);
  const cancel = stockAdjustmentApi.useCancel(id ?? '');

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={stockAdjustmentPaths.list}
        backLabel="All stock adjustments"
      />
    );
  }
  const adjustment = query.data;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={adjustment.number ?? 'Draft stock adjustment'}
        description={`${ADJUSTMENT_REASONS[adjustment.reason]} — ${adjustment.warehouse.name}`}
        badges={
          <DocumentStatusBadge
            status={adjustment.status}
            labels={DOCUMENT_STATUSES}
            kinds={POSTABLE_STATUS_KINDS}
          />
        }
        actions={
          <DocumentActions
            screen="inventory.adjustment"
            kind={POSTABLE_STATUS_KINDS[adjustment.status]}
            entity="stock adjustment"
            number={adjustment.number}
            editTo={stockAdjustmentPaths.edit(adjustment.id)}
            listTo={stockAdjustmentPaths.list}
            onDelete={() => remove.mutateAsync()}
            onPost={post.post}
            onCancel={() => cancel.mutateAsync()}
            postEffect={`The "Add" lines are added to and the "Remove" lines taken out of stock in ${adjustment.warehouse.name}; this is refused if a removal needs more than is in stock.`}
            cancelEffect="Every line is reversed; this is refused if stock it added is no longer there."
          />
        }
      />
      <Card>
        <CardContent>
          <DetailList>
            <DetailItem label="Number">{adjustment.number ?? 'Given when posted'}</DetailItem>
            <DetailItem label="Date">{formatDate(adjustment.documentDate)}</DetailItem>
            <DetailItem label="Warehouse">{`${adjustment.warehouse.code} — ${adjustment.warehouse.name}`}</DetailItem>
            <DetailItem label="Reason">{ADJUSTMENT_REASONS[adjustment.reason]}</DetailItem>
            <DetailItem label="Notes">{adjustment.notes}</DetailItem>
            <DetailItem label="Created">{formatDateTime(adjustment.createdAt)}</DetailItem>
            {adjustment.postedAt !== null && (
              <DetailItem label="Posted">{formatDateTime(adjustment.postedAt)}</DetailItem>
            )}
            {adjustment.cancelledAt !== null && (
              <DetailItem label="Cancelled">{formatDateTime(adjustment.cancelledAt)}</DetailItem>
            )}
          </DetailList>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Lines</CardTitle>
        </CardHeader>
        <CardContent>
          <StockDocumentLines lines={adjustment.lines} showDirection lineErrors={post.lineErrors} />
        </CardContent>
      </Card>
    </div>
  );
}
