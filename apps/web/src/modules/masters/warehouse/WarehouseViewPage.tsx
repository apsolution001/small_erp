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
import { warehouseApi, warehousePaths } from './warehouse.api';

/** `/masters/warehouses/:id`: one warehouse, with Edit and Deactivate / Activate per permission. */
export function WarehouseViewPage() {
  const id = useRecordId();
  const query = warehouseApi.useRecord(id);
  const setActive = warehouseApi.useSetActive(id ?? '');

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={warehousePaths.list}
        backLabel="All warehouses"
      />
    );
  }
  const warehouse = query.data;

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <PageHeader
        title={warehouse.code}
        description={warehouse.name}
        badges={<ActiveBadge isActive={warehouse.isActive} />}
        actions={
          <>
            <Can permission="masters.warehouse.deactivate">
              <ActiveToggleButton
                entity="warehouse"
                recordName={warehouse.code}
                isActive={warehouse.isActive}
                onConfirm={(active) => setActive.mutateAsync(active)}
              />
            </Can>
            <Can permission="masters.warehouse.edit">
              <Button asChild>
                <Link to={warehousePaths.edit(warehouse.id)}>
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
            <DetailItem label="Code">{warehouse.code}</DetailItem>
            <DetailItem label="Name">{warehouse.name}</DetailItem>
            <DetailItem label="Address">
              {warehouse.address === null ? null : (
                // Keep the line breaks typed in the address box.
                <span className="whitespace-pre-line">{warehouse.address}</span>
              )}
            </DetailItem>
            <DetailItem label="Uses bins">{warehouse.usesBins ? 'Yes' : 'No'}</DetailItem>
            <DetailItem label="Status">
              <ActiveBadge isActive={warehouse.isActive} />
            </DetailItem>
            <DetailItem label="Created">{formatDateTime(warehouse.createdAt)}</DetailItem>
            <DetailItem label="Last changed">{formatDateTime(warehouse.updatedAt)}</DetailItem>
          </DetailList>
        </CardContent>
      </Card>
    </div>
  );
}
