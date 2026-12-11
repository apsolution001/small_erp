import { AGEING_BUCKETS, type Outstanding } from '@erp/shared';
import { Download } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import { DataTable } from '@/components/data-table/DataTable';
import { formatAmount, formatDate } from '@/components/document/document-format';
import { UrlFilterCombobox } from '@/components/document/DocumentListFilters';
import { useDocumentList, type UrlFilters } from '@/components/document/use-document-list';
import { useAuthenticatedSession } from '@/core/auth/session-context';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { Can } from '@/core/permissions/Can';
import { hasPermission } from '@/core/permissions/permissions';
import { supplierApi } from '@/modules/masters/supplier/supplier.api';
import { purchaseBillPaths } from '@/modules/purchase/bill/bill.api';
import { ledgerEntryLabel } from '../accounts-format';
import { OUTSTANDING_LIST, OUTSTANDING_URL_FILTERS, outstandingApi } from './outstanding.api';
import { OutstandingPartyTotals } from './OutstandingPartyTotals';

type OutstandingRow = Outstanding['items'][number];
type OutstandingFilterName = keyof typeof OUTSTANDING_URL_FILTERS;

/** The open item: the bill as a link when the user may open bills; the opening balance as text. */
function OpenItemCell({ row }: { row: OutstandingRow }) {
  const session = useAuthenticatedSession();
  const label = ledgerEntryLabel(row.entryType, row.number);
  if (row.documentId === null || !hasPermission(session, 'purchase.bill.view')) return label;
  return (
    <Link className="underline underline-offset-4" to={purchaseBillPaths.view(row.documentId)}>
      {label}
    </Link>
  );
}

const column = dataTableColumnHelper<OutstandingRow>();
// Column ids are the server's sort names (party, dueDate, balance, daysOverdue).
const COLUMNS = column.columns([
  column.accessor((row) => row.party.name, { id: 'party', header: 'Supplier' }),
  column.display({
    id: 'document',
    header: 'Bill',
    cell: (info) => <OpenItemCell row={info.row.original} />,
  }),
  column.accessor('reference', { header: 'Supplier bill no.' }),
  column.accessor('documentDate', {
    header: 'Date',
    cell: (info) => formatDate(info.getValue()),
  }),
  column.accessor('dueDate', { header: 'Due date', cell: (info) => formatDate(info.getValue()) }),
  column.accessor('total', {
    header: 'Total',
    cell: (info) => formatAmount(info.getValue()),
    meta: { align: 'end' },
  }),
  column.accessor('paid', {
    header: 'Paid',
    cell: (info) => formatAmount(info.getValue()),
    meta: { align: 'end' },
  }),
  column.accessor('balance', {
    header: 'Balance',
    cell: (info) => formatAmount(info.getValue()),
    meta: { align: 'end' },
  }),
  column.accessor('daysOverdue', {
    header: 'Days overdue',
    cell: (info) => (info.getValue() === 0 ? '' : String(info.getValue())),
    meta: { align: 'end' },
  }),
  column.accessor('bucket', { header: 'Ageing', cell: (info) => AGEING_BUCKETS[info.getValue()] }),
]);

function OutstandingFilters({ urlFilters }: { urlFilters: UrlFilters<OutstandingFilterName> }) {
  return (
    <>
      <UrlFilterCombobox
        urlFilters={urlFilters}
        name="partyId"
        source={supplierApi.options}
        placeholder="All suppliers"
      />
      <Input
        type="date"
        className="w-auto"
        aria-label="Ageing as of"
        value={urlFilters.values.asOf ?? ''}
        onChange={(event) => {
          urlFilters.set({ asOf: event.target.value });
        }}
      />
    </>
  );
}

/**
 * `/accounts/outstanding?partyId=&asOf=`: Payable tab — every unpaid bill and the unpaid part of
 * each supplier's opening balance, aged by due date (Not due / 1–30 / 31–60 / 61–90 / 90+) as of
 * a date (default today), with totals per supplier and the money on account.
 */
export function OutstandingPage() {
  const { list, urlFilters, query, exportQuery } = useDocumentList(
    OUTSTANDING_LIST,
    OUTSTANDING_URL_FILTERS,
  );
  const report = outstandingApi.useReport(query);
  const exportCsv = outstandingApi.useExport();
  const answer = report.data;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Outstanding"
        description={
          answer === undefined
            ? 'Unpaid bills, aged by their due date.'
            : `Unpaid bills, aged by their due date as of ${formatDate(answer.asOf)}.`
        }
        actions={
          <Can permission="accounts.outstanding.export">
            <Button
              variant="outline"
              disabled={exportCsv.isPending}
              onClick={() => {
                exportCsv.mutate(exportQuery);
              }}
            >
              <Download />
              {exportCsv.isPending ? 'Exporting…' : 'Export CSV'}
            </Button>
          </Can>
        }
      />
      <FormAlert
        message={exportCsv.isError ? serverFormErrors(exportCsv.error, { fields: [] }).form : null}
      />
      <Tabs defaultValue="payable">
        <TabsList>
          <TabsTrigger value="payable">Payable</TabsTrigger>
        </TabsList>
        <TabsContent value="payable" className="flex flex-col gap-4">
          <DataTable
            columns={COLUMNS}
            list={list}
            query={report}
            hideSearch
            filters={<OutstandingFilters urlFilters={urlFilters} />}
            hideStatusFilter
            emptyMessage="No unpaid bills."
          />
          {answer !== undefined && (
            <Card>
              <CardHeader>
                <CardTitle>By supplier</CardTitle>
              </CardHeader>
              <CardContent>
                <OutstandingPartyTotals answer={answer} />
              </CardContent>
            </Card>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
