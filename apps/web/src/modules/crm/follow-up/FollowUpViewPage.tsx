import type { FollowUp } from '@erp/shared';
import { CircleCheck, Pencil } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { useForwardReturnTo } from '@/core/navigation/use-return-to';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { formatDateTime } from '@/core/page/format';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { Can } from '@/core/permissions/Can';
import { customerPaths } from '@/modules/masters/customer/customer.api';
import { leadPaths } from '../lead/lead.api';
import { followUpApi, followUpPaths, followUpTypeLabel } from './follow-up.api';
import { toMarkDoneRequest } from './follow-up-form';
import { FollowUpDue, FollowUpStatusBadge } from './FollowUpBadges';

function Party({ followUp }: { followUp: FollowUp }) {
  if (followUp.lead !== null) {
    return (
      <Link className="underline" to={leadPaths.view(followUp.lead.id)}>
        Lead: {followUp.lead.personName}
      </Link>
    );
  }
  if (followUp.customer !== null) {
    return (
      <Link className="underline" to={customerPaths.view(followUp.customer.id)}>
        Customer: {followUp.customer.code} — {followUp.customer.name}
      </Link>
    );
  }
  return null;
}

/** `/crm/activities/:id`: one activity, with Mark done and Edit per permission. */
export function FollowUpViewPage() {
  const id = useRecordId();
  const query = followUpApi.useRecord(id);
  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={followUpPaths.list}
        backLabel="All activities"
      />
    );
  }
  return <FollowUpView key={query.data.id} followUp={query.data} />;
}

/** The loaded activity. "Mark done" (planned only) saves it unchanged with status Done. */
function FollowUpView({ followUp }: { followUp: FollowUp }) {
  const markDone = followUpApi.useUpdate(followUp.id);
  // Opened from a lead's page (`?returnTo=`): its Edit form returns there too.
  const forwardReturnTo = useForwardReturnTo();
  const markDoneError = markDone.isError
    ? serverFormErrors(markDone.error, { fields: [] }).form
    : null;

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <PageHeader
        title={`${followUpTypeLabel(followUp.type)} activity`}
        description={<FollowUpDue followUp={followUp} />}
        badges={<FollowUpStatusBadge status={followUp.status} />}
        actions={
          <Can permission="crm.followUp.edit">
            {followUp.status === 'PLANNED' && (
              <Button
                variant="outline"
                disabled={markDone.isPending}
                onClick={() => {
                  markDone.mutate(toMarkDoneRequest(followUp));
                }}
              >
                <CircleCheck />
                {markDone.isPending ? 'Saving…' : 'Mark done'}
              </Button>
            )}
            <Button asChild>
              <Link to={forwardReturnTo(followUpPaths.edit(followUp.id))}>
                <Pencil />
                Edit
              </Link>
            </Button>
          </Can>
        }
      />
      <FormAlert message={markDoneError} />
      <Card>
        <CardHeader>
          <CardTitle>Details</CardTitle>
        </CardHeader>
        <CardContent>
          <DetailList>
            <DetailItem label="Type">{followUpTypeLabel(followUp.type)}</DetailItem>
            <DetailItem label="With">
              <Party followUp={followUp} />
            </DetailItem>
            <DetailItem label="Due (India time)">
              <FollowUpDue followUp={followUp} />
            </DetailItem>
            <DetailItem label="Assigned to">{followUp.assignedTo.name}</DetailItem>
            <DetailItem label="Status">
              <FollowUpStatusBadge status={followUp.status} />
            </DetailItem>
            <DetailItem label="Completed">
              {followUp.completedAt === null ? null : formatDateTime(followUp.completedAt)}
            </DetailItem>
            <DetailItem label="Notes">
              {followUp.notes === null ? null : (
                <span className="whitespace-pre-line">{followUp.notes}</span>
              )}
            </DetailItem>
            <DetailItem label="Outcome">
              {followUp.outcome === null ? null : (
                <span className="whitespace-pre-line">{followUp.outcome}</span>
              )}
            </DetailItem>
            <DetailItem label="Created">{formatDateTime(followUp.createdAt)}</DetailItem>
            <DetailItem label="Last changed">{formatDateTime(followUp.updatedAt)}</DetailItem>
          </DetailList>
        </CardContent>
      </Card>
    </div>
  );
}
