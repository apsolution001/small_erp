import type { PlatformAuditRow } from '@erp/shared';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import { DataTable } from '@/components/data-table/DataTable';
import type { ListConfig } from '@/components/data-table/list-state';
import { useLocalListState } from '@/components/data-table/use-local-list-state';
import { formatDateTime } from '@/core/page/format';
import { useOrganizationAudit } from '../organizations.api';

const OUTCOMES: Readonly<Record<PlatformAuditRow['outcome'], string>> = {
  success: 'Done',
  denied: 'Refused',
  failed: 'Failed',
};

/** Newest first, paged by the server; no search or sort (the API offers neither). */
const AUDIT_LIST: ListConfig<never> = { sortable: [] };

const column = dataTableColumnHelper<PlatformAuditRow>();
const COLUMNS = column.columns([
  column.accessor('createdAt', {
    header: 'When',
    cell: (info) => formatDateTime(info.getValue()),
  }),
  column.accessor('actorName', {
    header: 'By',
    cell: (info) => info.getValue() ?? 'System',
  }),
  column.accessor('action', { header: 'Action' }),
  column.accessor('summary', { header: 'Details' }),
  column.accessor('outcome', { header: 'Outcome', cell: (info) => OUTCOMES[info.getValue()] }),
]);

/**
 * What the Cipherverse team did to this organization (suspend, seats, payments), newest first.
 * The list state lives in the component, not the URL: the detail page's URL belongs to the
 * organization, and this is one card of it.
 */
export function OrganizationAuditCard({ organizationId }: { organizationId: string }) {
  const list = useLocalListState(AUDIT_LIST);
  const rows = useOrganizationAudit(organizationId, {
    page: list.state.page,
    pageSize: list.state.pageSize,
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Audit</CardTitle>
        <CardDescription>Changes made by the platform team, newest first.</CardDescription>
      </CardHeader>
      <CardContent>
        <DataTable
          columns={COLUMNS}
          list={list}
          query={rows}
          hideSearch
          hideStatusFilter
          emptyMessage="Nothing recorded yet."
        />
      </CardContent>
    </Card>
  );
}
