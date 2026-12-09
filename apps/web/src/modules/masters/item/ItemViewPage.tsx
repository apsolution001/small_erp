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
import { itemApi, itemPaths, itemTypeLabel } from './item.api';

/** `/masters/items/:id`: one item, with Edit and Deactivate / Activate per permission. */
export function ItemViewPage() {
  const id = useRecordId();
  const query = itemApi.useRecord(id);
  const setActive = itemApi.useSetActive(id ?? '');

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={itemPaths.list}
        backLabel="All items"
      />
    );
  }
  const item = query.data;

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <PageHeader
        title={item.code}
        description={item.name}
        badges={<ActiveBadge isActive={item.isActive} />}
        actions={
          <>
            <Can permission="masters.item.deactivate">
              <ActiveToggleButton
                entity="item"
                recordName={item.code}
                isActive={item.isActive}
                onConfirm={(active) => setActive.mutateAsync(active)}
              />
            </Can>
            <Can permission="masters.item.edit">
              <Button asChild>
                <Link to={itemPaths.edit(item.id)}>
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
            <DetailItem label="Code">{item.code}</DetailItem>
            <DetailItem label="Name">{item.name}</DetailItem>
            <DetailItem label="Item type">{itemTypeLabel(item.itemType)}</DetailItem>
            <DetailItem label="Unit (UOM)">{`${item.uom.code} – ${item.uom.name}`}</DetailItem>
            <DetailItem label="HSN code">{item.hsnCode}</DetailItem>
            <DetailItem label="GST rate">{`${String(item.gstRate)}%`}</DetailItem>
            <DetailItem label="Sale price">{item.salePrice}</DetailItem>
            <DetailItem label="Purchase price">{item.purchasePrice}</DetailItem>
            <DetailItem label="Reorder level">{`${item.reorderLevel} ${item.uom.code}`}</DetailItem>
            <DetailItem label="Status">
              <ActiveBadge isActive={item.isActive} />
            </DetailItem>
            <DetailItem label="Description">{item.description}</DetailItem>
            <DetailItem label="Created">{formatDateTime(item.createdAt)}</DetailItem>
            <DetailItem label="Last changed">{formatDateTime(item.updatedAt)}</DetailItem>
          </DetailList>
        </CardContent>
      </Card>
    </div>
  );
}
