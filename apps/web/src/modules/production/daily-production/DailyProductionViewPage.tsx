import { DOCUMENT_STATUSES, PRODUCTION_SECTIONS } from '@erp/shared';
import { Copy } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { formatDate } from '@/components/document/document-format';
import { POSTABLE_STATUS_KINDS } from '@/components/document/document-status';
import { DocumentActions } from '@/components/document/DocumentActions';
import { DocumentStatusBadge } from '@/components/document/DocumentStatusBadge';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { formatDateTime } from '@/core/page/format';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { Can } from '@/core/permissions/Can';
import { ProductionSectionLines } from './components/ProductionSectionLines';
import { dailyProductionApi, dailyProductionPaths } from './daily-production.api';
import { useProductionPost } from './use-production-post';

/**
 * `/production/daily-production/:id`: one production entry with its finished goods, raw material
 * and scrap, the life-cycle actions per permission, and Copy to New (any status). A post refused
 * for raw material stock lists the short items in the dialog; one refused for a line shows the
 * message under that line.
 */
export function DailyProductionViewPage() {
  const id = useRecordId();
  const query = dailyProductionApi.useRecord(id);
  const remove = dailyProductionApi.useDelete(id ?? '');
  const post = useProductionPost(dailyProductionApi.usePost(id ?? '').mutateAsync);
  const cancel = dailyProductionApi.useCancel(id ?? '');

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={dailyProductionPaths.list}
        backLabel="All production entries"
      />
    );
  }
  const entry = query.data;
  const into = `Into ${entry.fgWarehouse.name}`;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={entry.number ?? 'Draft production entry'}
        description={`Production of ${formatDate(entry.documentDate)}`}
        badges={
          <DocumentStatusBadge
            status={entry.status}
            labels={DOCUMENT_STATUSES}
            kinds={POSTABLE_STATUS_KINDS}
          />
        }
        actions={
          <>
            <Can permission="production.dailyProduction.create">
              <Button variant="outline" asChild>
                <Link to={dailyProductionPaths.copy(entry.id)}>
                  <Copy />
                  Copy to New
                </Link>
              </Button>
            </Can>
            <DocumentActions
              screen="production.dailyProduction"
              kind={POSTABLE_STATUS_KINDS[entry.status]}
              entity="production entry"
              number={entry.number}
              editTo={dailyProductionPaths.edit(entry.id)}
              listTo={dailyProductionPaths.list}
              onDelete={() => remove.mutateAsync()}
              onPost={post.post}
              onCancel={() => cancel.mutateAsync()}
              postEffect={`Finished goods and scrap are added to ${entry.fgWarehouse.name} and raw material is taken out of ${entry.rmWarehouse.name}; this is refused if a raw material needs more than is in stock.`}
              cancelEffect="Every line is reversed; this is refused if finished goods or scrap it added are no longer there."
            />
          </>
        }
      />
      <Card>
        <CardContent>
          <DetailList>
            <DetailItem label="Number">{entry.number ?? 'Given when posted'}</DetailItem>
            <DetailItem label="Date">{formatDate(entry.documentDate)}</DetailItem>
            <DetailItem label="Shift">{entry.shift?.name}</DetailItem>
            <DetailItem label="Raw material warehouse">{`${entry.rmWarehouse.code} — ${entry.rmWarehouse.name}`}</DetailItem>
            <DetailItem label="Finished goods warehouse">{`${entry.fgWarehouse.code} — ${entry.fgWarehouse.name}`}</DetailItem>
            <DetailItem label="Remarks">{entry.notes}</DetailItem>
            <DetailItem label="Created">{formatDateTime(entry.createdAt)}</DetailItem>
            {entry.postedAt !== null && (
              <DetailItem label="Posted">{formatDateTime(entry.postedAt)}</DetailItem>
            )}
            {entry.cancelledAt !== null && (
              <DetailItem label="Cancelled">{formatDateTime(entry.cancelledAt)}</DetailItem>
            )}
          </DetailList>
        </CardContent>
      </Card>
      <ProductionSectionLines
        title={PRODUCTION_SECTIONS.fgLines.label}
        description={into}
        lines={entry.fgLines}
        lineErrors={post.lineErrors.fgLines}
      />
      <ProductionSectionLines
        title={PRODUCTION_SECTIONS.rmLines.label}
        description={`Out of ${entry.rmWarehouse.name}`}
        lines={entry.rmLines}
        lineErrors={post.lineErrors.rmLines}
      />
      <ProductionSectionLines
        title={PRODUCTION_SECTIONS.scrapLines.label}
        description={into}
        lines={entry.scrapLines}
        lineErrors={post.lineErrors.scrapLines}
      />
    </div>
  );
}
