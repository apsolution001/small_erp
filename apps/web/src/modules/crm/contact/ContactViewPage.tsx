import { Pencil } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { ActiveBadge } from '@/core/active-status/ActiveBadge';
import { ActiveToggleButton } from '@/core/active-status/ActiveToggleButton';
import { useForwardReturnTo } from '@/core/navigation/use-return-to';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { formatDateTime } from '@/core/page/format';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { Can } from '@/core/permissions/Can';
import { contactApi, contactPaths } from './contact.api';
import { CONTACT_OWNER_KINDS, ownerLabel, ownerTypeLabel } from './contact-owners';

/**
 * `/masters/contact-persons/:id`: one contact person and who it belongs to (linked to the owner's page), with
 * Edit and Deactivate / Activate per permission.
 */
export function ContactViewPage() {
  const id = useRecordId();
  const query = contactApi.useRecord(id);
  const setActive = contactApi.useSetActive(id ?? '');
  // Opened from an owner's page (`?returnTo=`): its Edit form returns there too.
  const forwardReturnTo = useForwardReturnTo();

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={contactPaths.list}
        backLabel="All contact persons"
      />
    );
  }
  const contact = query.data;
  const owner = contact.owner;
  const ownerKind = CONTACT_OWNER_KINDS[owner.type];
  const ownerText = ownerLabel(owner);

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <PageHeader
        title={contact.name}
        description={`${ownerTypeLabel(owner.type)}: ${owner.name}`}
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
                entity="contact person"
                recordName={contact.name}
                isActive={contact.isActive}
                onConfirm={(active) => setActive.mutateAsync(active)}
              />
            </Can>
            <Can permission="crm.contact.edit">
              <Button asChild>
                <Link to={forwardReturnTo(contactPaths.edit(contact.id))}>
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
            <DetailItem label={`Belongs to (${ownerTypeLabel(owner.type)})`}>
              <Can permission={ownerKind.viewPermission} fallback={ownerText}>
                <Link className="underline" to={ownerKind.view(owner.id)}>
                  {ownerText}
                </Link>
              </Can>
            </DetailItem>
            <DetailItem label="Name">{contact.name}</DetailItem>
            <DetailItem label="Designation">{contact.designation}</DetailItem>
            <DetailItem label="Mobile">{contact.mobile}</DetailItem>
            <DetailItem label="Email">{contact.email}</DetailItem>
            {owner.type !== 'LEAD' && (
              <DetailItem label="Primary contact person">
                {contact.isPrimary ? 'Yes' : 'No'}
              </DetailItem>
            )}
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
