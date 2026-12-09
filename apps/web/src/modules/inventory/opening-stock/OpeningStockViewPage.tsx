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
import { openingStockApi, openingStockPaths } from './opening-stock.api';

/**
 * `/inventory/opening-stock/:id`: one opening stock with its lines and the life-cycle actions per
 * permission. A refused post (the one-time rule: the item already has opening stock or other
 * movements in the warehouse) shows its message under the line it is about.
 */
export function OpeningStockViewPage() {
  const id = useRecordId();
  const query = openingStockApi.useRecord(id);
  const remove = openingStockApi.useDelete(id ?? '');
  const post = useStockDocumentPost(openingStockApi.usePost(id ?? '').mutateAsync);
  const cancel = openingStockApi.useCancel(id ?? '');

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={openingStockPaths.list}
        backLabel="All opening stock"
      />
    );
  }
  const record = query.data;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={record.number ?? 'Draft opening stock'}
        description={record.warehouse.name}
        badges={
          <DocumentStatusBadge
            status={record.status}
            labels={DOCUMENT_STATUSES}
            kinds={POSTABLE_STATUS_KINDS}
          />
        }
        actions={
          <DocumentActions
            screen="inventory.openingStock"
            kind={POSTABLE_STATUS_KINDS[record.status]}
            entity="opening stock"
            number={record.number}
            editTo={openingStockPaths.edit(record.id)}
            listTo={openingStockPaths.list}
            onDelete={() => remove.mutateAsync()}
            onPost={post.post}
            onCancel={() => cancel.mutateAsync()}
            postEffect={`The quantities are added to stock in ${record.warehouse.name}.`}
            cancelEffect="The quantities it added are taken out of stock again; this is refused if that stock is no longer there."
          />
        }
      />
      <Card>
        <CardContent>
          <DetailList>
            <DetailItem label="Number">{record.number ?? 'Given when posted'}</DetailItem>
            <DetailItem label="Date">{formatDate(record.documentDate)}</DetailItem>
            <DetailItem label="Warehouse">{`${record.warehouse.code} — ${record.warehouse.name}`}</DetailItem>
            <DetailItem label="Notes">{record.notes}</DetailItem>
            <DetailItem label="Created">{formatDateTime(record.createdAt)}</DetailItem>
            {record.postedAt !== null && (
              <DetailItem label="Posted">{formatDateTime(record.postedAt)}</DetailItem>
            )}
            {record.cancelledAt !== null && (
              <DetailItem label="Cancelled">{formatDateTime(record.cancelledAt)}</DetailItem>
            )}
          </DetailList>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Lines</CardTitle>
        </CardHeader>
        <CardContent>
          <StockDocumentLines lines={record.lines} lineErrors={post.lineErrors} />
        </CardContent>
      </Card>
    </div>
  );
}
