import { Download, Plus } from 'lucide-react';
import { Link } from 'react-router';
import type { PaymentTerm } from '@erp/shared';
import { Button } from '@/components/ui/button';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import { DataTable } from '@/components/data-table/DataTable';
import { toListQuery } from '@/components/data-table/list-state';
import { useListState } from '@/components/data-table/use-list-state';
import { ActiveBadge } from '@/core/active-status/ActiveBadge';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { ImportExcelButton } from '@/core/excel-import/ImportExcelButton';
import { Can } from '@/core/permissions/Can';
import { PAYMENT_TERM_LIST, paymentTermApi, paymentTermPaths } from './payment-term.api';

const column = dataTableColumnHelper<PaymentTerm>();
const COLUMNS = column.columns([
  column.accessor('name', { header: 'Name' }),
  column.accessor('days', { header: 'Days', meta: { align: 'end' } }),
  column.accessor('isActive', {
    header: 'Status',
    cell: (info) => <ActiveBadge isActive={info.getValue()} />,
  }),
]);

/** `/masters/payment-terms`: payment terms, searched, sorted and paged on the server. */
export function PaymentTermListPage() {
  const list = useListState(PAYMENT_TERM_LIST);
  const query = paymentTermApi.useList(toListQuery(list.state));
  const exportExcel = paymentTermApi.useExport();

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Payment terms"
        description="How many days are allowed to pay, such as Net 30."
        actions={
          <>
            <Can permission="masters.paymentTerm.export">
              <Button
                variant="outline"
                disabled={exportExcel.isPending}
                onClick={() => {
                  exportExcel.mutate(toListQuery(list.state, { paging: false }));
                }}
              >
                <Download />
                {exportExcel.isPending ? 'Exporting…' : 'Export Excel'}
              </Button>
            </Can>
            <ImportExcelButton target="paymentTerm" invalidate={paymentTermApi.keys.all} />
            <Can permission="masters.paymentTerm.create">
              <Button asChild>
                <Link to={paymentTermPaths.create}>
                  <Plus />
                  New payment term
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
        rowHref={(term) => paymentTermPaths.view(term.id)}
        searchPlaceholder="Search name…"
        emptyMessage="No payment terms yet."
      />
    </div>
  );
}
