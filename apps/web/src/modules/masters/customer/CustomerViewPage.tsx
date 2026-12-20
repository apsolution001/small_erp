import { INDIAN_STATES, type Address } from '@erp/shared';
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
import { customerApi, customerPaths } from './customer.api';

/** `27 — Maharashtra`, or the bare code if the list no longer has it. */
function stateLabel(stateCode: string): string {
  const name = (INDIAN_STATES as Readonly<Record<string, string>>)[stateCode];
  return name === undefined ? stateCode : `${stateCode} — ${name}`;
}

function AddressDetails({ address }: { address: Address }) {
  return (
    <DetailList>
      <DetailItem label="Address">
        {address.address === null ? null : (
          <span className="whitespace-pre-line">{address.address}</span>
        )}
      </DetailItem>
      <DetailItem label="City">{address.city}</DetailItem>
      <DetailItem label="State">{stateLabel(address.stateCode)}</DetailItem>
      <DetailItem label="Pincode">{address.pincode}</DetailItem>
    </DetailList>
  );
}

/** `/masters/customers/:id`: one customer, with Edit and Deactivate / Activate per permission. */
export function CustomerViewPage() {
  const id = useRecordId();
  const query = customerApi.useRecord(id);
  const setActive = customerApi.useSetActive(id ?? '');

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={customerPaths.list}
        backLabel="All customers"
      />
    );
  }
  const customer = query.data;

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <PageHeader
        title={customer.code}
        description={customer.name}
        badges={<ActiveBadge isActive={customer.isActive} />}
        actions={
          <>
            <Can permission="masters.customer.deactivate">
              <ActiveToggleButton
                entity="customer"
                recordName={customer.code}
                isActive={customer.isActive}
                onConfirm={(active) => setActive.mutateAsync(active)}
              />
            </Can>
            <Can permission="masters.customer.edit">
              <Button asChild>
                <Link to={customerPaths.edit(customer.id)}>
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
            <DetailItem label="Code">{customer.code}</DetailItem>
            <DetailItem label="Name">{customer.name}</DetailItem>
            <DetailItem label="Mobile">{customer.mobile}</DetailItem>
            <DetailItem label="Email">{customer.email}</DetailItem>
            <DetailItem label="GSTIN">{customer.gstin}</DetailItem>
            <DetailItem label="Opening balance">
              {openingBalanceText(customer.openingBalance, customer.openingBalanceDate)}
            </DetailItem>
            <DetailItem label="Status">
              <ActiveBadge isActive={customer.isActive} />
            </DetailItem>
            <DetailItem label="Created">{formatDateTime(customer.createdAt)}</DetailItem>
            <DetailItem label="Last changed">{formatDateTime(customer.updatedAt)}</DetailItem>
          </DetailList>
        </CardContent>
      </Card>
      <ContactPersonsCard
        title="Contact persons"
        persons={customer.contactPersons}
        withPrimary
        personHref={contactPaths.view}
        addHref={contactPaths.createFor('CUSTOMER', customer.id)}
      />
      <Card>
        <CardHeader>
          <CardTitle>Billing address</CardTitle>
        </CardHeader>
        <CardContent>
          <AddressDetails address={customer.billing} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Shipping address</CardTitle>
        </CardHeader>
        <CardContent>
          {customer.shippingSameAsBilling ? (
            <p className="text-muted-foreground">Same as billing address</p>
          ) : customer.shipping === null ? (
            <p className="text-muted-foreground">No shipping address</p>
          ) : (
            <AddressDetails address={customer.shipping} />
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Payment term</CardTitle>
        </CardHeader>
        <CardContent>
          <DetailList>
            <DetailItem label="Default payment term">{customer.paymentTerm?.name}</DetailItem>
          </DetailList>
        </CardContent>
      </Card>
    </div>
  );
}
