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
import { binApi, binPaths } from './bin.api';

/** `/inventory/bins/:id`: one bin, with Edit and Deactivate / Activate per permission. */
export function BinViewPage() {
  const id = useRecordId();
  const query = binApi.useRecord(id);
  const setActive = binApi.useSetActive(id ?? '');

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={binPaths.list}
        backLabel="All bins"
      />
    );
  }
  const bin = query.data;

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <PageHeader
        title={bin.code}
        description={`${bin.name} · ${bin.warehouse.code} ${bin.warehouse.name}`}
        badges={<ActiveBadge isActive={bin.isActive} />}
        actions={
          <>
            <Can permission="inventory.bin.deactivate">
              <ActiveToggleButton
                entity="bin"
                recordName={bin.code}
                isActive={bin.isActive}
                onConfirm={(active) => setActive.mutateAsync(active)}
              />
            </Can>
            <Can permission="inventory.bin.edit">
              <Button asChild>
                <Link to={binPaths.edit(bin.id)}>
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
            <DetailItem label="Warehouse">
              {bin.warehouse.code} {bin.warehouse.name}
            </DetailItem>
            <DetailItem label="Code">{bin.code}</DetailItem>
            <DetailItem label="Name">{bin.name}</DetailItem>
            <DetailItem label="Status">
              <ActiveBadge isActive={bin.isActive} />
            </DetailItem>
            <DetailItem label="Created">{formatDateTime(bin.createdAt)}</DetailItem>
            <DetailItem label="Last changed">{formatDateTime(bin.updatedAt)}</DetailItem>
          </DetailList>
        </CardContent>
      </Card>
    </div>
  );
}
