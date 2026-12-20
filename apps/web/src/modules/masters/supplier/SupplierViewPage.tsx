import { INDIAN_STATES } from '@erp/shared';
import { Pencil } from 'lucide-react';
import { Link } from 'react-router';
import { ContactPersonsCard } from '@/components/contact-persons/ContactPersonsCard';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ActiveBadge } from '@/core/active-status/ActiveBadge';
import { ActiveToggleButton } from '@/core/active-status/ActiveToggleButton';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { formatDateTime } from '@/core/page/format';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { Can } from '@/core/permissions/Can';
import { contactPaths } from '@/modules/crm/contact/contact.api';
import { openingBalanceText } from '../opening-balance';
import { supplierApi, supplierPaths } from './supplier.api';

/** "27 — Maharashtra"; an unknown code (not in the backend's list) is shown as stored. */
function stateLabel(stateCode: string): string {
  const name = (INDIAN_STATES as Readonly<Record<string, string>>)[stateCode];
  return name === undefined ? stateCode : `${stateCode} — ${name}`;
}

/** `/masters/suppliers/:id`: one supplier, with Edit and Deactivate / Activate per permission. */
export function SupplierViewPage() {
  const id = useRecordId();
  const query = supplierApi.useRecord(id);
  const setActive = supplierApi.useSetActive(id ?? '');

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={supplierPaths.list}
        backLabel="All suppliers"
      />
    );
  }
  const supplier = query.data;

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <PageHeader
        title={supplier.code}
        description={supplier.name}
        badges={<ActiveBadge isActive={supplier.isActive} />}
        actions={
          <>
            <Can permission="masters.supplier.deactivate">
              <ActiveToggleButton
                entity="supplier"
                recordName={supplier.code}
                isActive={supplier.isActive}
                onConfirm={(active) => setActive.mutateAsync(active)}
              />
            </Can>
            <Can permission="masters.supplier.edit">
              <Button asChild>
                <Link to={supplierPaths.edit(supplier.id)}>
                  <Pencil />
                  Edit
                </Link>
              </Button>
            </Can>
          </>
        }
      />
      <Card>
        <CardHeader>
          <CardTitle>Details</CardTitle>
        </CardHeader>
        <CardContent>
          <DetailList>
            <DetailItem label="Code">{supplier.code}</DetailItem>
            <DetailItem label="Name">{supplier.name}</DetailItem>
            <DetailItem label="Mobile">{supplier.mobile}</DetailItem>
            <DetailItem label="Email">{supplier.email}</DetailItem>
            <DetailItem label="GSTIN">{supplier.gstin}</DetailItem>
            <DetailItem label="TDS %">{supplier.tdsPct}</DetailItem>
            <DetailItem label="Opening balance">
              {openingBalanceText(supplier.openingBalance, supplier.openingBalanceDate)}
            </DetailItem>
            <DetailItem label="Status">
              <ActiveBadge isActive={supplier.isActive} />
            </DetailItem>
            <DetailItem label="Created">{formatDateTime(supplier.createdAt)}</DetailItem>
            <DetailItem label="Last changed">{formatDateTime(supplier.updatedAt)}</DetailItem>
          </DetailList>
        </CardContent>
      </Card>
      <ContactPersonsCard
        title="Contact persons"
        persons={supplier.contactPersons}
        withPrimary
        personHref={contactPaths.view}
        addHref={contactPaths.createFor('SUPPLIER', supplier.id)}
      />
      <Card>
        <CardHeader>
          <CardTitle>Address</CardTitle>
        </CardHeader>
        <CardContent>
          <DetailList>
            <DetailItem label="Address">
              {supplier.address.address === null ? null : (
                <span className="whitespace-pre-line">{supplier.address.address}</span>
              )}
            </DetailItem>
            <DetailItem label="City">{supplier.address.city}</DetailItem>
            <DetailItem label="State">{stateLabel(supplier.address.stateCode)}</DetailItem>
            <DetailItem label="Pincode">{supplier.address.pincode}</DetailItem>
          </DetailList>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Payment term</CardTitle>
        </CardHeader>
        <CardContent>
          <DetailList>
            <DetailItem label="Payment term">{supplier.paymentTerm?.name}</DetailItem>
          </DetailList>
        </CardContent>
      </Card>
    </div>
  );
}
