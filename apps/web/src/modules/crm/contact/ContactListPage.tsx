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
import { OptionsCombobox } from '@/core/options/OptionsCombobox';
import { PageHeader } from '@/core/page/PageHeader';
import { Can } from '@/core/permissions/Can';
import { customerApi } from '@/modules/masters/customer/customer.api';
import {
  CONTACT_LIST,
  contactApi,
  contactPaths,
  readCustomerParam,
  withCustomerParam,
  withCustomerQuery,
} from './contact.api';

const column = dataTableColumnHelper<Contact>();
// Column ids are the server's sort names: `customer` sorts by the customer's name.
const COLUMNS = column.columns([
  column.accessor('name', { header: 'Name' }),
  column.accessor((contact) => contact.customer.name, { id: 'customer', header: 'Customer' }),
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

/** `/crm/contacts`: contact people of customers, searched, filtered, sorted and paged on the server. */
export function ContactListPage() {
  const list = useListState(CONTACT_LIST);
  const [params, setParams] = useSearchParams();
  const customerId = readCustomerParam(params);
  const query = contactApi.useList(withCustomerQuery(toListQuery(list.state), customerId));
  const exportCsv = contactApi.useExport();

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Contacts"
        description="The people you deal with at each customer."
        actions={
          <>
            <Can permission="crm.contact.export">
              <Button
                variant="outline"
                disabled={exportCsv.isPending}
                onClick={() => {
                  exportCsv.mutate(
                    withCustomerQuery(toListQuery(list.state, { paging: false }), customerId),
                  );
                }}
              >
                <Download />
                {exportCsv.isPending ? 'Exporting…' : 'Export CSV'}
              </Button>
            </Can>
            <Can permission="crm.contact.create">
              <Button asChild>
                <Link
                  to={
                    customerId === null ? contactPaths.create : contactPaths.createFor(customerId)
                  }
                >
                  <Plus />
                  New contact
                </Link>
              </Button>
            </Can>
          </>
        }
      />
      <FormAlert
        message={exportCsv.isError ? serverFormErrors(exportCsv.error, { fields: [] }).form : null}
      />
      <DataTable
        columns={COLUMNS}
        list={list}
        query={query}
        rowHref={(contact) => contactPaths.view(contact.id)}
        searchPlaceholder="Search name, mobile, email or customer…"
        filters={
          <div className="w-64">
            <OptionsCombobox
              source={customerApi.options}
              value={customerId}
              placeholder="All customers"
              clearable
              onChange={(id) => {
                setParams((current) => withCustomerParam(current, id));
              }}
            />
          </div>
        }
        emptyMessage={customerId === null ? 'No contacts yet.' : 'No contacts for this customer.'}
      />
    </div>
  );
}
