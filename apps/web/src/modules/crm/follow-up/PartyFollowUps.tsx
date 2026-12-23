import { FOLLOW_UP_STATUSES, FOLLOW_UP_TYPES } from '@erp/shared';
import { Plus } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { DataTable } from '@/components/data-table/DataTable';
import { useListState } from '@/components/data-table/use-list-state';
import { recordOptions } from '@/core/forms/select-options';
import { useLinkWithReturnTo } from '@/core/navigation/use-return-to';
import { Can } from '@/core/permissions/Can';
import { ListFilterSelect } from '../lead/ListFilterSelect';
import { toWorkListQuery } from '../lead/work-list';
import { FOLLOW_UP_LIST, followUpApi, followUpPaths } from './follow-up.api';
import { PARTY_FOLLOW_UP_COLUMNS } from './follow-up-columns';

const STATUS_OPTIONS = recordOptions(FOLLOW_UP_STATUSES);
const TYPE_OPTIONS = recordOptions(FOLLOW_UP_TYPES);

/**
 * The activities (follow-ups in code) of one lead, on the lead's View page, with "Add activity"
 * opening the form with the lead chosen. The form and an opened activity's Edit come back to this
 * page (`?returnTo=`). The list state is in the page's URL, like every list. Render it inside
 * `<Can permission="crm.followUp.view">`.
 */
export function PartyFollowUps({ leadId }: { leadId: string }) {
  const list = useListState(FOLLOW_UP_LIST);
  const query = followUpApi.useList(toWorkListQuery(list.state, { leadId }));
  const linkBack = useLinkWithReturnTo();

  return (
    <Card>
      <CardHeader>
        <CardTitle>Activities</CardTitle>
        <Can permission="crm.followUp.create">
          <CardAction>
            <Button variant="outline" asChild>
              <Link to={linkBack(followUpPaths.create({ leadId }))}>
                <Plus />
                Add activity
              </Link>
            </Button>
          </CardAction>
        </Can>
      </CardHeader>
      <CardContent>
        <DataTable
          columns={PARTY_FOLLOW_UP_COLUMNS}
          list={list}
          query={query}
          rowHref={(followUp) => linkBack(followUpPaths.view(followUp.id))}
          searchPlaceholder="Search activities…"
          filters={
            <>
              <ListFilterSelect
                list={list}
                name="status"
                label="Status"
                allLabel="All statuses"
                options={STATUS_OPTIONS}
              />
              <ListFilterSelect
                list={list}
                name="type"
                label="Type"
                allLabel="All types"
                options={TYPE_OPTIONS}
              />
            </>
          }
          hideStatusFilter
          emptyMessage="No activities for this lead yet."
        />
      </CardContent>
    </Card>
  );
}
