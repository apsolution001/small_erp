import { FOLLOW_UP_STATUSES, FOLLOW_UP_TYPES } from '@erp/shared';
import { Download, Plus } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DataTable } from '@/components/data-table/DataTable';
import { useListState, type ListController } from '@/components/data-table/use-list-state';
import { useAuthenticatedSession } from '@/core/auth/session-context';
import { FormAlert } from '@/core/forms/FormAlert';
import { recordOptions } from '@/core/forms/select-options';
import { serverFormErrors } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { Can } from '@/core/permissions/Can';
import { ListFilterSelect } from '../lead/ListFilterSelect';
import { useUrlFilters, type UrlFilters } from '../lead/use-url-filters';
import { isIsoDate, isUuid, toWorkListQuery } from '../lead/work-list';
import { FOLLOW_UP_LIST, followUpApi, followUpPaths } from './follow-up.api';
import { FOLLOW_UP_COLUMNS } from './follow-up-columns';

const STATUS_OPTIONS = recordOptions(FOLLOW_UP_STATUSES);
const TYPE_OPTIONS = recordOptions(FOLLOW_UP_TYPES);

/** Filters whose values cannot be listed up front, kept in the URL (`?assignedToId=&dueFrom=`). */
const FOLLOW_UP_URL_FILTERS = { assignedToId: isUuid, dueFrom: isIsoDate, dueTo: isIsoDate };
type FollowUpUrlFilter = keyof typeof FOLLOW_UP_URL_FILTERS;

function FollowUpFilters<S extends string>({
  list,
  urlFilters,
  currentUserId,
}: {
  list: ListController<S>;
  urlFilters: UrlFilters<FollowUpUrlFilter>;
  currentUserId: string;
}) {
  const mine = urlFilters.values.assignedToId === currentUserId;
  return (
    <>
      <Button
        variant={mine ? 'default' : 'outline'}
        aria-pressed={mine}
        onClick={() => {
          urlFilters.set({ assignedToId: mine ? null : currentUserId });
        }}
      >
        My activities
      </Button>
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
      <div>
        <Input
          type="date"
          aria-label="Due from"
          title="Due from"
          value={urlFilters.values.dueFrom ?? ''}
          onChange={(event) => {
            urlFilters.set({ dueFrom: event.target.value });
          }}
        />
      </div>
      <div>
        <Input
          type="date"
          aria-label="Due to"
          title="Due to"
          value={urlFilters.values.dueTo ?? ''}
          onChange={(event) => {
            urlFilters.set({ dueTo: event.target.value });
          }}
        />
      </div>
    </>
  );
}

/**
 * `/crm/activities`: calls, meetings, emails, WhatsApp messages and visits to do, filtered (mine, status, type, due dates),
 * sorted and paged on the server. Planned ones past their due time are marked Overdue.
 */
export function FollowUpListPage() {
  const session = useAuthenticatedSession();
  const list = useListState(FOLLOW_UP_LIST);
  const urlFilters = useUrlFilters(FOLLOW_UP_URL_FILTERS);
  const query = followUpApi.useList(toWorkListQuery(list.state, urlFilters.values));
  const exportExcel = followUpApi.useExport();

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Activities"
        description="Calls, meetings, emails, WhatsApp messages and visits planned with leads and customers."
        actions={
          <>
            <Can permission="crm.followUp.export">
              <Button
                variant="outline"
                disabled={exportExcel.isPending}
                onClick={() => {
                  exportExcel.mutate(
                    toWorkListQuery(list.state, urlFilters.values, { paging: false }),
                  );
                }}
              >
                <Download />
                {exportExcel.isPending ? 'Exporting…' : 'Export Excel'}
              </Button>
            </Can>
            <Can permission="crm.followUp.create">
              <Button asChild>
                <Link to={followUpPaths.create()}>
                  <Plus />
                  New activity
                </Link>
              </Button>
            </Can>
          </>
        }
      />
      <FormAlert
        message={
          exportExcel.isError ? serverFormErrors(exportExcel.error, { fields: [] }).form : null
        }
      />
      <DataTable
        columns={FOLLOW_UP_COLUMNS}
        list={list}
        query={query}
        rowHref={(followUp) => followUpPaths.view(followUp.id)}
        searchPlaceholder="Search activities…"
        filters={
          <FollowUpFilters list={list} urlFilters={urlFilters} currentUserId={session.user.id} />
        }
        hideStatusFilter
        emptyMessage="No activities yet."
      />
    </div>
  );
}
