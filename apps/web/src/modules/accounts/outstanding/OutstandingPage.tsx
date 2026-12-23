import { AGEING_BUCKETS, type Outstanding, type ReportPartyType } from '@erp/shared';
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
import { ledgerEntryLabel } from '../accounts-format';
import { documentPage, PARTY_SIDES, REPORT_SIDES, sideOf } from '../party-sides';
import { OUTSTANDING_LIST, OUTSTANDING_URL_FILTERS, outstandingApi } from './outstanding.api';
import { OutstandingPartyTotals } from './OutstandingPartyTotals';

type OutstandingRow = Outstanding['items'][number];
type OutstandingFilterName = keyof typeof OUTSTANDING_URL_FILTERS;

/** The open item: the bill / invoice as a link when the user may open it; the opening as text. */
function OpenItemCell({ row }: { row: OutstandingRow }) {
  const session = useAuthenticatedSession();
  const label = ledgerEntryLabel(row.entryType, row.number);
  const page = row.documentId === null ? null : documentPage(row.entryType, row.documentId);
  if (page === null || !hasPermission(session, page.permission)) return label;
  return (
    <Link className="underline underline-offset-4" to={page.to}>
      {label}
    </Link>
  );
}

const column = dataTableColumnHelper<OutstandingRow>();

function outstandingColumns(type: ReportPartyType) {
  const side = PARTY_SIDES[type];
  const supplier = type === 'SUPPLIER';
  // Column ids are the server's sort names (party, dueDate, balance, daysOverdue).
  return column.columns([
    column.accessor((row) => row.party.name, { id: 'party', header: side.label }),
    column.display({
      id: 'document',
      header: side.document,
      cell: (info) => <OpenItemCell row={info.row.original} />,
    }),
    ...(supplier ? [column.accessor('reference', { header: 'Supplier bill no.' })] : []),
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
      header: supplier ? 'Paid' : 'Received',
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
    column.accessor('bucket', {
      header: 'Ageing',
      cell: (info) => AGEING_BUCKETS[info.getValue()],
    }),
  ]);
}

const COLUMNS: Readonly<Record<ReportPartyType, ReturnType<typeof outstandingColumns>>> = {
  SUPPLIER: outstandingColumns('SUPPLIER'),
  CUSTOMER: outstandingColumns('CUSTOMER'),
};

function OutstandingFilters({
  urlFilters,
  type,
}: {
  urlFilters: UrlFilters<OutstandingFilterName>;
  type: ReportPartyType;
}) {
  const side = PARTY_SIDES[type];
  return (
    <>
      <UrlFilterCombobox
        key={type}
        urlFilters={urlFilters}
        name="partyId"
        source={side.options}
        placeholder={`All ${side.plural}`}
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
 * `/accounts/outstanding?partyType=&partyId=&asOf=`: Payable tab — every unpaid bill and the
 * unpaid part of each supplier's opening balance; Receivable tab — the same for customers'
 * invoices. Aged by due date (Not due / 1–30 / 31–60 / 61–90 / 90+) as of a date (default today),
 * with totals per party and the money on account.
 */
export function OutstandingPage() {
  const { list, urlFilters, query, exportQuery } = useDocumentList(
    OUTSTANDING_LIST,
    OUTSTANDING_URL_FILTERS,
  );
  const type = sideOf(urlFilters.values.partyType);
  const side = PARTY_SIDES[type];
  const report = outstandingApi.useReport(query);
  const exportExcel = outstandingApi.useExport();
  const answer = report.data?.partyType === type ? report.data : undefined;
  const what = type === 'SUPPLIER' ? 'Unpaid bills' : 'Unpaid invoices';

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Outstanding"
        description={
          answer === undefined
            ? `${what}, aged by their due date.`
            : `${what}, aged by their due date as of ${formatDate(answer.asOf)}.`
        }
        actions={
          <Can permission="accounts.outstanding.export">
            <Button
              variant="outline"
              disabled={exportExcel.isPending}
              onClick={() => {
                exportExcel.mutate(exportQuery);
              }}
            >
              <Download />
              {exportExcel.isPending ? 'Exporting…' : 'Export Excel'}
            </Button>
          </Can>
        }
      />
      <FormAlert
        message={
          exportExcel.isError ? serverFormErrors(exportExcel.error, { fields: [] }).form : null
        }
      />
      <Tabs
        value={type}
        onValueChange={(value) => {
          urlFilters.set({ partyType: value, partyId: null });
        }}
      >
        <TabsList>
          {REPORT_SIDES.map((key) => (
            <TabsTrigger key={key} value={key}>
              {PARTY_SIDES[key].tab}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value={type} className="flex flex-col gap-4">
          <DataTable
            columns={COLUMNS[type]}
            list={list}
            query={report}
            hideSearch
            filters={<OutstandingFilters urlFilters={urlFilters} type={type} />}
            hideStatusFilter
            emptyMessage={`No ${what.toLowerCase()}.`}
          />
          {answer !== undefined && (
            <Card>
              <CardHeader>
                <CardTitle>{`By ${side.label.toLowerCase()}`}</CardTitle>
              </CardHeader>
              <CardContent>
                <OutstandingPartyTotals answer={answer} partyLabel={side.label} />
              </CardContent>
            </Card>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
