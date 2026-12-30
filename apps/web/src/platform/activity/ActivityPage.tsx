import { PLATFORM_ACTIVITY_TYPES, type PlatformActivityRow } from '@erp/shared';
import { Link } from 'react-router';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import { DataTable } from '@/components/data-table/DataTable';
import { UrlFilterCombobox } from '@/components/document/DocumentListFilters';
import { useDocumentList } from '@/components/document/use-document-list';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { recordOptions } from '@/core/forms/select-options';
import { formatDateTime } from '@/core/page/format';
import { PageHeader } from '@/core/page/PageHeader';
import { ListFilterSelect } from '@/modules/crm/lead/ListFilterSelect';
import { organizationOptionsSource } from '../login-audit/login-audit.api';
import { PLATFORM_PATHS } from '../platform-paths';
import {
  ACTIVITY_LIST,
  ACTIVITY_URL_FILTERS,
  teamMemberOptionsSource,
  useActivity,
} from './activity.api';

const TYPE_OPTIONS = recordOptions(PLATFORM_ACTIVITY_TYPES);

const OUTCOMES = { success: 'Done', denied: 'Refused', failed: 'Failed' } as const;

const column = dataTableColumnHelper<PlatformActivityRow>();
const COLUMNS = column.columns([
  column.accessor('createdAt', {
    header: 'When',
    cell: (info) => formatDateTime(info.getValue()),
  }),
  column.accessor('member', {
    header: 'By',
    cell: (info) => info.getValue()?.name ?? 'System',
  }),
  column.accessor('summary', { header: 'What' }),
  column.accessor('organization', {
    header: 'Organization',
    cell: (info) => {
      const organization = info.getValue();
      if (organization === null) return '—';
      return (
        <Button variant="link" asChild>
          <Link to={PLATFORM_PATHS.organization(organization.id)}>{organization.name}</Link>
        </Button>
      );
    },
  }),
  column.accessor('outcome', {
    header: 'Outcome',
    cell: (info) => {
      const outcome = info.getValue();
      return (
        <Badge variant={outcome === 'success' ? 'secondary' : 'destructive'}>
          {OUTCOMES[outcome]}
        </Badge>
      );
    },
  }),
  column.accessor('ip', { header: 'IP', cell: (info) => info.getValue() ?? '—' }),
]);

/** `/platform/activity`: what the Cipherverse team did, newest first. Filters live in the URL. */
export function ActivityPage() {
  const { list, urlFilters, query } = useDocumentList(ACTIVITY_LIST, ACTIVITY_URL_FILTERS);
  const rows = useActivity(query);
  const { from, to } = urlFilters.values;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Team activity"
        description="What each Cipherverse team member did in this panel. Logins are in the login audit."
      />
      <DataTable
        columns={COLUMNS}
        list={list}
        query={rows}
        hideSearch
        hideStatusFilter
        filters={
          <>
            <Input
              type="date"
              className="w-auto"
              aria-label="From date"
              value={from ?? ''}
              max={to}
              onChange={(event) => {
                urlFilters.set({ from: event.target.value });
              }}
            />
            <Input
              type="date"
              className="w-auto"
              aria-label="To date"
              value={to ?? ''}
              min={from}
              onChange={(event) => {
                urlFilters.set({ to: event.target.value });
              }}
            />
            <UrlFilterCombobox
              urlFilters={urlFilters}
              name="memberId"
              source={teamMemberOptionsSource}
              placeholder="All team members"
            />
            <UrlFilterCombobox
              urlFilters={urlFilters}
              name="companyId"
              source={organizationOptionsSource}
              placeholder="All organizations"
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
        emptyMessage="No activity found."
      />
    </div>
  );
}
