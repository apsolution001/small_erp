import type { LeadDetail } from '@erp/shared';
import { Pencil, UserCheck } from 'lucide-react';
import { Link } from 'react-router';
import { ContactPersonsCard } from '@/components/contact-persons/ContactPersonsCard';
import { formatAmount, formatDate } from '@/components/document/document-format';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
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
import { leadStageApi } from '../lead-stage/lead-stage.api';
import { LeadStageBadge } from '../lead-stage/LeadStageBadge';
import { leadApi, leadDisplayName, leadPaths, leadSourceLabel, leadSubtitle } from './lead.api';
import { LeadTimelineCard } from './LeadTimelineCard';
import { MoveStageMenu } from './MoveStageMenu';

/** The lead's customer, linked to its page for users who may open it. */
function CustomerLink({ customer }: { customer: NonNullable<LeadDetail['customer']> }) {
  const label = `${customer.code} — ${customer.name}`;
  return (
    <Can permission="masters.customer.view" fallback={label}>
      <Link className="underline" to={customerPaths.view(customer.id)}>
        {label}
      </Link>
    </Can>
  );
}

/** Move to… (another active stage), Convert to customer (only without a customer) and Edit. */
function LeadActions({
  lead,
  move,
}: {
  lead: LeadDetail;
  move: ReturnType<typeof leadApi.useMoveStage>;
}) {
  const stages = leadStageApi.useStages();
  // Converting edits the lead AND creates a customer: the API checks both, so the button does too.
  const canEditLead = usePermission('crm.lead.edit');
  const canCreateCustomer = usePermission('masters.customer.create');
  const canConvert = canEditLead && canCreateCustomer && lead.customer === null;

  return (
    <>
      <Can permission="crm.lead.edit">
        <MoveStageMenu
          name={leadDisplayName(lead)}
          stageId={lead.stage.id}
          stages={stages.data ?? []}
          pending={move.isPending}
          size="default"
          onMove={(stageId) => {
            move.mutate({ id: lead.id, stageId });
          }}
        />
      </Can>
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
  );
}

/**
 * `/crm/leads/:id`: one lead (deal) with its stage, value and customer, its other people, its
 * follow-ups and its timeline (history). Move to…, Convert to customer (only while it has no
 * customer) and Edit per permission; a lead with a customer stays editable.
 */
export function LeadViewPage() {
  const id = useRecordId();
  const query = leadApi.useRecord(id);
  const move = leadApi.useMoveStage();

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

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={leadDisplayName(lead)}
        description={leadSubtitle(lead) ?? undefined}
        badges={<LeadStageBadge stage={lead.stage} />}
        actions={<LeadActions lead={lead} move={move} />}
      />
      <FormAlert
        message={move.isError ? serverFormErrors(move.error, { fields: [] }).form : null}
      />
      <div className="grid items-start gap-4 xl:grid-cols-3">
        <div className="flex flex-col gap-4 xl:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Details</CardTitle>
            </CardHeader>
            <CardContent>
              <DetailList>
                <DetailItem label="Title">{lead.title}</DetailItem>
                <DetailItem label="Person name">{lead.personName}</DetailItem>
                <DetailItem label="Company name">{lead.companyName}</DetailItem>
                <DetailItem label="Mobile">{lead.mobile}</DetailItem>
                <DetailItem label="Email">{lead.email}</DetailItem>
                <DetailItem label="Customer">
                  {lead.customer === null ? null : <CustomerLink customer={lead.customer} />}
                </DetailItem>
                <DetailItem label="Stage">
                  <LeadStageBadge stage={lead.stage} />
                </DetailItem>
                <DetailItem label="Expected value">{formatAmount(lead.expectedValue)}</DetailItem>
                <DetailItem label="Expected close date">
                  {lead.expectedCloseDate === null ? null : formatDate(lead.expectedCloseDate)}
                </DetailItem>
                <DetailItem label="Assigned to">{lead.assignedTo?.name}</DetailItem>
                <DetailItem label="Source">{leadSourceLabel(lead.source)}</DetailItem>
                <DetailItem label="Notes">
                  {lead.notes === null ? null : (
                    <span className="whitespace-pre-line">{lead.notes}</span>
                  )}
                </DetailItem>
                <DetailItem label="Closed">
                  {lead.closedAt === null ? null : formatDateTime(lead.closedAt)}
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
            addHref={contactPaths.createFor('LEAD', lead.id)}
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
