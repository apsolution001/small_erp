import type { Contact } from '@erp/shared';
import { Download, Plus } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import { DataTable } from '@/components/data-table/DataTable';
import { toListQuery } from '@/components/data-table/list-state';
import { useListState } from '@/components/data-table/use-list-state';
import { ActiveBadge } from '@/core/active-status/ActiveBadge';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { Can } from '@/core/permissions/Can';
import {
  CONTACT_LIST,
  contactApi,
  contactPaths,
  readOwnerParams,
  withOwnerParams,
  withOwnerQuery,
} from './contact.api';
import { ownerLabel, ownerTypeLabel } from './contact-owners';
import { ContactOwnerFilters } from './ContactOwnerFilters';

const column = dataTableColumnHelper<Contact>();
// Column ids are the server's sort names: `owner` sorts by the owner's name.
const COLUMNS = column.columns([
  column.accessor('name', { header: 'Name' }),
  column.accessor((contact) => ownerLabel(contact.owner), {
    id: 'owner',
    header: 'Belongs to',
    cell: (info) => (
      <div className="flex items-center gap-2">
        <Badge variant="outline">{ownerTypeLabel(info.row.original.owner.type)}</Badge>
        {info.getValue()}
      </div>
    ),
  }),
  column.accessor('designation', { header: 'Designation' }),
  column.accessor('mobile', { header: 'Mobile' }),
  column.accessor('email', { header: 'Email' }),
  column.accessor('isPrimary', {
    header: 'Primary',
    cell: (info) => (info.getValue() ? <Badge variant="outline">Primary</Badge> : null),
  }),
  column.accessor('isActive', {
    header: 'Status',
    cell: (info) => <ActiveBadge isActive={info.getValue()} />,
  }),
]);

/**
 * `/masters/contact-persons`: the contact persons of every customer, supplier and lead (typed in their
 * owner's form), searched, filtered, sorted and paged on the server.
 */
export function ContactListPage() {
  const list = useListState(CONTACT_LIST);
  const [params, setParams] = useSearchParams();
  const owner = readOwnerParams(params);
  const query = contactApi.useList(withOwnerQuery(toListQuery(list.state), owner));
  const exportExcel = contactApi.useExport();

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Contact persons"
        description="The people you deal with at your customers, suppliers and leads."
        actions={
          <>
            <Can permission="crm.contact.export">
              <Button
                variant="outline"
                disabled={exportExcel.isPending}
                onClick={() => {
                  exportExcel.mutate(
                    withOwnerQuery(toListQuery(list.state, { paging: false }), owner),
                  );
                }}
              >
                <Download />
                {exportExcel.isPending ? 'Exporting…' : 'Export Excel'}
              </Button>
            </Can>
            <Can permission="crm.contact.create">
              <Button asChild>
                <Link
                  to={
                    owner.ownerType === null
                      ? contactPaths.create
                      : contactPaths.createFor(owner.ownerType, owner.ownerId)
                  }
                >
                  <Plus />
                  New contact person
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
        columns={COLUMNS}
        list={list}
        query={query}
        rowHref={(contact) => contactPaths.view(contact.id)}
        searchPlaceholder="Search name, mobile, email or who they belong to…"
        filters={
          <ContactOwnerFilters
            filter={owner}
            onChange={(next) => {
              setParams((current) => withOwnerParams(current, next));
            }}
          />
        }
        emptyMessage={
          owner.ownerType === null
            ? 'No contact persons yet.'
            : 'No contact persons match the filter.'
        }
      />
    </div>
  );
}
