import type { Item } from '@erp/shared';
import { Pencil } from 'lucide-react';
import { Link, useLocation } from 'react-router';
import { formatQuantity } from '@/components/document/document-format';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ActiveBadge } from '@/core/active-status/ActiveBadge';
import { ActiveToggleButton } from '@/core/active-status/ActiveToggleButton';
import { FormAlert } from '@/core/forms/FormAlert';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { formatDateTime } from '@/core/page/format';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { Can } from '@/core/permissions/Can';
import { HsnReminder } from './components/HsnReminder';
import { ItemPhoto } from './components/ItemPhoto';
import { itemApi, itemPaths, itemTypeLabel } from './item.api';
import { photoErrorOf } from './item-photo.api';
import { isHsnMissing, itemTaxTypeLabel } from './item-tax';

/** `/masters/items/:id`: one item, with Edit and Deactivate / Activate per permission. */
export function ItemViewPage() {
  const id = useRecordId();
  const query = itemApi.useRecord(id);
  const photoError = photoErrorOf(useLocation().state);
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
      <FormAlert
        message={
          photoError !== null && item.photoUpdatedAt === null
            ? `The item is saved, but its photo is not. ${photoError} Upload it again below.`
            : null
        }
      />
      <DetailsCard item={item} />
      <TaxCard item={item} />
      <PricesCard item={item} />
      <StockCard item={item} />
    </div>
  );
}

function DetailsCard({ item }: { item: Item }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Details</CardTitle>
      </CardHeader>
      <CardContent>
        <DetailList>
          <DetailItem label="Photo">
            <ItemPhoto item={item} />
          </DetailItem>
          <DetailItem label="Description">{item.description}</DetailItem>
          <DetailItem label="Code">{item.code}</DetailItem>
          <DetailItem label="Name">{item.name}</DetailItem>
          <DetailItem label="Item type">{itemTypeLabel(item.itemType)}</DetailItem>
          <DetailItem label="Sales item">{item.isSales ? 'Yes' : 'No'}</DetailItem>
          <DetailItem label="Purchase item">{item.isPurchase ? 'Yes' : 'No'}</DetailItem>
          <DetailItem label="Unit (UOM)">{codeAndName(item.uom)}</DetailItem>
          <DetailItem label="Second unit">{secondUnit(item)}</DetailItem>
          <DetailItem label="Brand">{item.brand}</DetailItem>
          <DetailItem label="Part number">{item.partNumber}</DetailItem>
          <DetailItem label="Size / specification">{item.size}</DetailItem>
          <DetailItem label="Material grade">{item.materialGrade}</DetailItem>
          <DetailItem label="Weight per unit (kg)">
            {Number(item.weightPerUnit) === 0 ? null : formatQuantity(item.weightPerUnit, 0)}
          </DetailItem>
          <DetailItem label="Barcode">{item.barcode}</DetailItem>
          <DetailItem label="Status">
            <ActiveBadge isActive={item.isActive} />
          </DetailItem>
          <DetailItem label="Created">{formatDateTime(item.createdAt)}</DetailItem>
          <DetailItem label="Last changed">{formatDateTime(item.updatedAt)}</DetailItem>
        </DetailList>
      </CardContent>
    </Card>
  );
}

function TaxCard({ item }: { item: Item }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Tax</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {isHsnMissing(item.taxType, item.hsnCode) && <HsnReminder />}
        <DetailList>
          <DetailItem label="HSN code">{item.hsnCode}</DetailItem>
          <DetailItem label="Tax type">{itemTaxTypeLabel(item.taxType)}</DetailItem>
          <DetailItem label="GST rate">{`${String(item.gstRate)}%`}</DetailItem>
        </DetailList>
      </CardContent>
    </Card>
  );
}

function PricesCard({ item }: { item: Item }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Prices</CardTitle>
      </CardHeader>
      <CardContent>
        <DetailList>
          <DetailItem label="Sale price">{item.salePrice}</DetailItem>
          <DetailItem label="Purchase price">{item.purchasePrice}</DetailItem>
        </DetailList>
      </CardContent>
    </Card>
  );
}

function StockCard({ item }: { item: Item }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Stock and buying</CardTitle>
      </CardHeader>
      <CardContent>
        <DetailList>
          <DetailItem label="Reorder level">
            {quantityOrNone(item.reorderLevel, item.uom)}
          </DetailItem>
          <DetailItem label="Maximum stock level">
            {quantityOrNone(item.maxStockLevel, item.uom)}
          </DetailItem>
          <DetailItem label="Minimum order quantity">
            {quantityOrNone(item.minOrderQty, item.uom)}
          </DetailItem>
          <DetailItem label="Default supplier">{codeAndName(item.defaultSupplier)}</DetailItem>
          <DetailItem label="Delivery days from supplier">
            {item.leadTimeDays === 0 ? null : String(item.leadTimeDays)}
          </DetailItem>
          <DetailItem label="Default warehouse">{codeAndName(item.defaultWarehouse)}</DetailItem>
        </DetailList>
      </CardContent>
    </Card>
  );
}

/** `20 PCS`; 0 = the item has no such level or minimum. */
function quantityOrNone(quantity: string, uom: Item['uom']): string | null {
  return Number(quantity) === 0 ? null : `${formatQuantity(quantity, uom.decimals)} ${uom.code}`;
}

/** `BOX (1 BOX = 12 PCS)`, or `null` when the item has only its main unit. */
function secondUnit({ uom, secondUom, secondUomFactor }: Item): string | null {
  if (secondUom === null || secondUomFactor === null) return null;
  const size = formatQuantity(secondUomFactor, 0);
  return `${secondUom.code} (1 ${secondUom.code} = ${size} ${uom.code})`;
}

function codeAndName(ref: { code: string; name: string } | null): string | null {
  return ref === null ? null : `${ref.code} – ${ref.name}`;
}
