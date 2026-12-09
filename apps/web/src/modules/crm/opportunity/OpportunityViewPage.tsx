import type { Opportunity } from '@erp/shared';
import { Pencil } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { formatDateTime } from '@/core/page/format';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { Can } from '@/core/permissions/Can';
import { customerPaths } from '@/modules/masters/customer/customer.api';
import { MoveStageMenu } from './MoveStageMenu';
import { opportunityApi, opportunityPaths } from './opportunity.api';
import { formatDate, partyOf } from './opportunity-display';
import { StageBadge } from './StageBadge';

/** Path of a lead's View page (the Leads screens live at `/crm/leads`). */
const leadViewPath = (id: string) => `/crm/leads/${id}`;

/** The lead or customer, linked to its page for users who may open it. */
function PartyLink({ opportunity }: { opportunity: Opportunity }) {
  const party = partyOf(opportunity);
  if (party === null) return null;
  if (party.kind === 'customer' && opportunity.customer !== null) {
    const label = `${opportunity.customer.code} — ${opportunity.customer.name}`;
    return (
      <Can permission="masters.customer.view" fallback={label}>
        <Link className="underline" to={customerPaths.view(party.id)}>
          {label}
        </Link>
      </Can>
    );
  }
  return (
    <Can permission="crm.lead.view" fallback={party.name}>
      <Link className="underline" to={leadViewPath(party.id)}>
        {party.name}
      </Link>
    </Can>
  );
}

/** `/crm/opportunities/:id`: one opportunity, with Move to… and Edit per permission. */
export function OpportunityViewPage() {
  const id = useRecordId();
  const query = opportunityApi.useRecord(id);
  const move = opportunityApi.useMoveStage();

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={opportunityPaths.list}
        backLabel="All opportunities"
      />
    );
  }
  const opportunity = query.data;

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <PageHeader
        title={opportunity.title}
        badges={<StageBadge stage={opportunity.stage} />}
        actions={
          <Can permission="crm.opportunity.edit">
            <MoveStageMenu
              title={opportunity.title}
              stage={opportunity.stage}
              pending={move.isPending}
              size="default"
              onMove={(stage) => {
                move.mutate({ id: opportunity.id, from: opportunity.stage, stage });
              }}
            />
            <Button asChild>
              <Link to={opportunityPaths.edit(opportunity.id)}>
                <Pencil />
                Edit
              </Link>
            </Button>
          </Can>
        }
      />
      <FormAlert
        message={move.isError ? serverFormErrors(move.error, { fields: [] }).form : null}
      />
      <Card>
        <CardContent>
          <DetailList>
            <DetailItem label="Title">{opportunity.title}</DetailItem>
            <DetailItem label={opportunity.customer !== null ? 'Customer' : 'Lead'}>
              <PartyLink opportunity={opportunity} />
            </DetailItem>
            <DetailItem label="Stage">
              <StageBadge stage={opportunity.stage} />
            </DetailItem>
            <DetailItem label="Expected value">{opportunity.expectedValue}</DetailItem>
            <DetailItem label="Expected close date">
              {formatDate(opportunity.expectedCloseDate)}
            </DetailItem>
            <DetailItem label="Owner">{opportunity.owner.name}</DetailItem>
            <DetailItem label="Notes">
              {opportunity.notes === null ? null : (
                <span className="whitespace-pre-line">{opportunity.notes}</span>
              )}
            </DetailItem>
            <DetailItem label="Closed">
              {opportunity.closedAt === null ? null : formatDateTime(opportunity.closedAt)}
            </DetailItem>
            <DetailItem label="Created">{formatDateTime(opportunity.createdAt)}</DetailItem>
            <DetailItem label="Last changed">{formatDateTime(opportunity.updatedAt)}</DetailItem>
          </DetailList>
        </CardContent>
      </Card>
    </div>
  );
}
