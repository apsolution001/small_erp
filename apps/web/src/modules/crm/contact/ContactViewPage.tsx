import { Pencil } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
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
import { customerPaths } from '@/modules/masters/customer/customer.api';
import { contactApi, contactPaths } from './contact.api';

/** `/crm/contacts/:id`: one contact, with Edit and Deactivate / Activate per permission. */
export function ContactViewPage() {
  const id = useRecordId();
  const query = contactApi.useRecord(id);
  const setActive = contactApi.useSetActive(id ?? '');

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={contactPaths.list}
        backLabel="All contacts"
      />
    );
  }
  const contact = query.data;
  const customerLabel = `${contact.customer.code} — ${contact.customer.name}`;

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <PageHeader
        title={contact.name}
        description={contact.customer.name}
        badges={
          <>
            {contact.isPrimary && <Badge variant="outline">Primary</Badge>}
            <ActiveBadge isActive={contact.isActive} />
          </>
        }
        actions={
          <>
            <Can permission="crm.contact.deactivate">
              <ActiveToggleButton
                entity="contact"
                recordName={contact.name}
                isActive={contact.isActive}
                onConfirm={(active) => setActive.mutateAsync(active)}
              />
            </Can>
            <Can permission="crm.contact.edit">
              <Button asChild>
                <Link to={contactPaths.edit(contact.id)}>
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
            <DetailItem label="Customer">
              <Can permission="masters.customer.view" fallback={customerLabel}>
                <Link className="underline" to={customerPaths.view(contact.customer.id)}>
                  {customerLabel}
                </Link>
              </Can>
            </DetailItem>
            <DetailItem label="Name">{contact.name}</DetailItem>
            <DetailItem label="Designation">{contact.designation}</DetailItem>
            <DetailItem label="Mobile">{contact.mobile}</DetailItem>
            <DetailItem label="Email">{contact.email}</DetailItem>
            <DetailItem label="Primary contact">{contact.isPrimary ? 'Yes' : 'No'}</DetailItem>
            <DetailItem label="Status">
              <ActiveBadge isActive={contact.isActive} />
            </DetailItem>
            <DetailItem label="Created">{formatDateTime(contact.createdAt)}</DetailItem>
            <DetailItem label="Last changed">{formatDateTime(contact.updatedAt)}</DetailItem>
          </DetailList>
        </CardContent>
      </Card>
    </div>
  );
}
