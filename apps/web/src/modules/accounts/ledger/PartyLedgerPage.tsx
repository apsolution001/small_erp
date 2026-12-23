import type { PartyLedger } from '@erp/shared';
import { Download } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import { DataTable } from '@/components/data-table/DataTable';
import { formatDate } from '@/components/document/document-format';
import { DateRangeFilter, UrlFilterCombobox } from '@/components/document/DocumentListFilters';
import { useDocumentList, type UrlFilters } from '@/components/document/use-document-list';
import { useAuthenticatedSession } from '@/core/auth/session-context';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { PageHeader } from '@/core/page/PageHeader';
import { Can } from '@/core/permissions/Can';
import { hasPermission } from '@/core/permissions/permissions';
import { formatBalance, formatMoneyCell, ledgerEntryLabel } from '../accounts-format';
import { documentPage, PARTY_SIDES, sideOf } from '../party-sides';
import { PartyTypeSelect } from '../PartyTypeSelect';
import { PARTY_LEDGER_LIST, PARTY_LEDGER_URL_FILTERS, partyLedgerApi } from './ledger.api';

type LedgerRow = PartyLedger['items'][number];
type LedgerFilterName = keyof typeof PARTY_LEDGER_URL_FILTERS;
type Nature = PartyLedger['nature'];

/** The row's document as a link to its View page when the user may open it. */
function LedgerEntryCell({ row }: { row: LedgerRow }) {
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

const column = dataTableColumnHelper<LedgerRow>();

/** The ledger's columns; the balance is shown on the party's natural side. */
function ledgerColumns(nature: Nature) {
  // The `date` id is the server's sort name.
  return column.columns([
    column.accessor('date', { header: 'Date', cell: (info) => formatDate(info.getValue()) }),
    column.display({
      id: 'entry',
      header: 'Entry',
      cell: (info) => <LedgerEntryCell row={info.row.original} />,
    }),
    column.accessor('reference', { header: 'Reference' }),
    column.accessor('debit', {
      header: 'Debit',
      cell: (info) => formatMoneyCell(info.getValue()),
      meta: { align: 'end' },
    }),
    column.accessor('credit', {
      header: 'Credit',
      cell: (info) => formatMoneyCell(info.getValue()),
      meta: { align: 'end' },
    }),
    column.accessor('tds', {
      header: 'of which TDS',
      cell: (info) => formatMoneyCell(info.getValue()),
      meta: { align: 'end' },
    }),
    column.accessor('balance', {
      header: 'Balance',
      cell: (info) => formatBalance(info.getValue(), nature),
      meta: { align: 'end' },
    }),
  ]);
}

const COLUMNS: Readonly<Record<Nature, ReturnType<typeof ledgerColumns>>> = {
  PAYABLE: ledgerColumns('PAYABLE'),
  RECEIVABLE: ledgerColumns('RECEIVABLE'),
};

function LedgerFilters({ urlFilters }: { urlFilters: UrlFilters<LedgerFilterName> }) {
  const side = PARTY_SIDES[sideOf(urlFilters.values.partyType)];
  return (
    <>
      <PartyTypeSelect urlFilters={urlFilters} />
      <UrlFilterCombobox
        // A new source per side: the combobox must not keep the other side's choice.
        key={side.label}
        urlFilters={urlFilters}
        name="partyId"
        source={side.options}
        placeholder={`Choose a ${side.label.toLowerCase()}`}
      />
      <DateRangeFilter urlFilters={urlFilters} />
    </>
  );
}

/** The party, its balance before the range, the range's totals and the closing balance. */
function LedgerSummary({
  answer,
  dateFrom,
}: {
  answer: PartyLedger;
  dateFrom: string | undefined;
}) {
  const payable = answer.nature === 'PAYABLE';
  return (
    <Card>
      <CardContent>
        <DetailList>
          <DetailItem label={PARTY_SIDES[answer.party.type].label}>
            {`${answer.party.code} — ${answer.party.name}`}
          </DetailItem>
          <DetailItem
            label={
              dateFrom === undefined ? 'Opening balance' : `Balance before ${formatDate(dateFrom)}`
            }
          >
            {formatBalance(answer.openingBalance, answer.nature)}
          </DetailItem>
          <DetailItem label={payable ? 'Total debit (paid)' : 'Total debit (invoiced)'}>
            {formatMoneyCell(answer.totalDebit)}
          </DetailItem>
          <DetailItem label={payable ? 'Total credit (billed)' : 'Total credit (received)'}>
            {formatMoneyCell(answer.totalCredit)}
          </DetailItem>
          <DetailItem label="Closing balance">
            {formatBalance(answer.closingBalance, answer.nature)}
          </DetailItem>
        </DetailList>
      </CardContent>
    </Card>
  );
}

/**
 * `/accounts/ledger?partyType=&partyId=&dateFrom=&dateTo=`: a supplier's posted bills (credit) and
 * payments incl. TDS (debit) — Cr = we owe — or a customer's posted invoices (debit) and receipts
 * incl. TDS (credit) — Dr = owed to us — oldest first, with the running balance. Nothing is
 * requested until a party is chosen.
 */
export function PartyLedgerPage() {
  const { list, urlFilters, query, exportQuery } = useDocumentList(
    PARTY_LEDGER_LIST,
    PARTY_LEDGER_URL_FILTERS,
  );
  const { partyId, dateFrom } = urlFilters.values;
  const partyType = sideOf(urlFilters.values.partyType);
  const report = partyLedgerApi.useReport(partyId === undefined ? null : query);
  const exportExcel = partyLedgerApi.useExport();
  const answer = report.data;
  const nature: Nature = partyType === 'CUSTOMER' ? 'RECEIVABLE' : 'PAYABLE';

  let body: ReactNode;
  if (partyId === undefined) {
    body = (
      <>
        <div className="flex flex-wrap items-center gap-2">
          <LedgerFilters urlFilters={urlFilters} />
        </div>
        <Card>
          <CardContent className="text-muted-foreground">
            {partyType === 'CUSTOMER'
              ? 'Choose a customer to see its invoices, receipts and running balance.'
              : 'Choose a supplier to see its bills, payments and running balance.'}
          </CardContent>
        </Card>
      </>
    );
  } else {
    body = (
      <>
        {answer !== undefined && <LedgerSummary answer={answer} dateFrom={dateFrom} />}
        <DataTable
          columns={COLUMNS[nature]}
          list={list}
          query={report}
          hideSearch
          filters={<LedgerFilters urlFilters={urlFilters} />}
          hideStatusFilter
          emptyMessage="Nothing posted for these filters."
        />
      </>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Party ledger"
        description="A supplier's bills and payments, or a customer's invoices and receipts, with the balance after each one."
        actions={
          <Can permission="accounts.ledger.export">
            <Button
              variant="outline"
              disabled={partyId === undefined || exportExcel.isPending}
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
      {body}
    </div>
  );
}
