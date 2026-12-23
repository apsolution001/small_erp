import { Pencil, UserCheck } from 'lucide-react';
import { Link } from 'react-router';
import { ContactPersonsCard } from '@/components/contact-persons/ContactPersonsCard';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { formatDateTime } from '@/core/page/format';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { Can } from '@/core/permissions/Can';
import { usePermission } from '@/core/permissions/use-permission';
import { customerPaths } from '@/modules/masters/customer/customer.api';
import { contactPaths } from '../contact/contact.api';
import { PartyFollowUps } from '../follow-up/PartyFollowUps';
import { leadApi, leadPaths, leadSourceLabel } from './lead.api';
import { LeadStatusBadge } from './LeadStatusBadge';
import { LeadTimelineCard } from './LeadTimelineCard';

/**
 * `/crm/leads/:id`: one lead, its follow-ups, its timeline (history), and Edit / Convert to customer per permission (not
 * once converted: then it links to its customer).
 */
export function LeadViewPage() {
  const id = useRecordId();
  const query = leadApi.useRecord(id);
  // Converting edits the lead AND creates a customer: the API checks both, so the button does too.
  const canEditLead = usePermission('crm.lead.edit');
  const canCreateCustomer = usePermission('masters.customer.create');
  const canConvert = canEditLead && canCreateCustomer;

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={leadPaths.list}
        backLabel="All leads"
      />
    );
  }
  const lead = query.data;
  const converted = lead.convertedCustomer;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={lead.personName}
        description={lead.companyName ?? undefined}
        badges={<LeadStatusBadge status={lead.status} />}
        actions={
          converted === null ? (
            <>
              {canConvert && (
                <Button variant="outline" asChild>
                  <Link to={leadPaths.convert(lead.id)}>
                    <UserCheck />
                    Convert to customer
                  </Link>
                </Button>
              )}
              <Can permission="crm.lead.edit">
                <Button asChild>
                  <Link to={leadPaths.edit(lead.id)}>
                    <Pencil />
                    Edit
                  </Link>
                </Button>
              </Can>
            </>
          ) : undefined
        }
      />
      <div className="grid items-start gap-4 xl:grid-cols-3">
        <div className="flex flex-col gap-4 xl:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Details</CardTitle>
            </CardHeader>
            <CardContent>
              <DetailList>
                <DetailItem label="Person name">{lead.personName}</DetailItem>
                <DetailItem label="Company name">{lead.companyName}</DetailItem>
                <DetailItem label="Mobile">{lead.mobile}</DetailItem>
                <DetailItem label="Email">{lead.email}</DetailItem>
                <DetailItem label="Source">{leadSourceLabel(lead.source)}</DetailItem>
                <DetailItem label="Status">
                  <LeadStatusBadge status={lead.status} />
                </DetailItem>
                <DetailItem label="Assigned to">{lead.assignedTo?.name}</DetailItem>
                <DetailItem label="Customer">
                  {converted === null ? null : (
                    <Link className="underline" to={customerPaths.view(converted.id)}>
                      {converted.code} — {converted.name}
                    </Link>
                  )}
                </DetailItem>
                <DetailItem label="Notes">
                  {lead.notes === null ? null : (
                    <span className="whitespace-pre-line">{lead.notes}</span>
                  )}
                </DetailItem>
                <DetailItem label="Created">{formatDateTime(lead.createdAt)}</DetailItem>
                <DetailItem label="Last changed">{formatDateTime(lead.updatedAt)}</DetailItem>
              </DetailList>
            </CardContent>
          </Card>
          <ContactPersonsCard
            title="Other contact persons"
            persons={lead.contactPersons}
            withPrimary={false}
            personHref={contactPaths.view}
            // A converted lead's people moved to its customer: add new ones there.
            addHref={converted === null ? contactPaths.createFor('LEAD', lead.id) : null}
          />
          <Can permission="crm.followUp.view">
            <PartyFollowUps leadId={lead.id} />
          </Can>
        </div>
        <LeadTimelineCard leadId={lead.id} />
      </div>
    </div>
  );
}
