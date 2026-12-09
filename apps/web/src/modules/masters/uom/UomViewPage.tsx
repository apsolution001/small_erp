import { Pencil } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { ActiveBadge } from '@/core/active-status/ActiveBadge';
import { ActiveToggleButton } from '@/core/active-status/ActiveToggleButton';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { formatDateTime } from '@/core/page/format';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { Can } from '@/core/permissions/Can';
import { uomApi, uomPaths } from './uom.api';

/** `/masters/uoms/:id`: one unit, with Edit and Deactivate / Activate per permission. */
export function UomViewPage() {
  const id = useRecordId();
  const query = uomApi.useRecord(id);
  const setActive = uomApi.useSetActive(id ?? '');

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={uomPaths.list}
        backLabel="All units"
      />
    );
  }
  const uom = query.data;

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <PageHeader
        title={uom.code}
        description={uom.name}
        badges={<ActiveBadge isActive={uom.isActive} />}
        actions={
          <>
            <Can permission="masters.uom.deactivate">
              <ActiveToggleButton
                entity="unit"
                recordName={uom.code}
                isActive={uom.isActive}
                onConfirm={(active) => setActive.mutateAsync(active)}
              />
            </Can>
            <Can permission="masters.uom.edit">
              <Button asChild>
                <Link to={uomPaths.edit(uom.id)}>
                  <Pencil />
                  Edit
                </Link>
              </Button>
            </Can>
          </>
        }
      />
      <Card>
        <CardContent>
          <DetailList>
            <DetailItem label="Code">{uom.code}</DetailItem>
            <DetailItem label="Name">{uom.name}</DetailItem>
            <DetailItem label="Decimals">{uom.decimals}</DetailItem>
            <DetailItem label="Status">
              <ActiveBadge isActive={uom.isActive} />
            </DetailItem>
            <DetailItem label="Created">{formatDateTime(uom.createdAt)}</DetailItem>
            <DetailItem label="Last changed">{formatDateTime(uom.updatedAt)}</DetailItem>
          </DetailList>
        </CardContent>
      </Card>
    </div>
  );
}
