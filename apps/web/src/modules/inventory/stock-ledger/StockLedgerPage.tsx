import type { stockLedgerResponseSchema } from '@erp/shared';
import { Download } from 'lucide-react';
import { useMemo, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import { DataTable } from '@/components/data-table/DataTable';
import { formatDate } from '@/components/document/document-format';
import type { DocumentItemRef } from '@/components/document/document-items';
import { DateRangeFilter, UrlFilterCombobox } from '@/components/document/DocumentListFilters';
import { useDocumentList, type UrlFilters } from '@/components/document/use-document-list';
import { useAuthenticatedSession } from '@/core/auth/session-context';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { PageHeader } from '@/core/page/PageHeader';
import { Can } from '@/core/permissions/Can';
import { hasPermission } from '@/core/permissions/permissions';
import { itemApi } from '@/modules/masters/item/item.api';
import { warehouseApi } from '@/modules/masters/warehouse/warehouse.api';
import { BinFilter } from '../bin/BinFilter';
import { formatMovementQty, formatStockQty } from '../report-format';
import { documentTypeLabel, ledgerDocumentPage } from './ledger-documents';
import { STOCK_LEDGER_LIST, STOCK_LEDGER_URL_FILTERS, stockLedgerApi } from './stock-ledger.api';

type StockLedgerAnswer = z.infer<typeof stockLedgerResponseSchema>;
type StockLedgerRow = StockLedgerAnswer['items'][number];
type LedgerFilterName = keyof typeof STOCK_LEDGER_URL_FILTERS;

/** The row's document: type name and number, a link to its View page when the user may open it. */
function LedgerDocumentCell({ row }: { row: StockLedgerRow }) {
  const session = useAuthenticatedSession();
  const label = documentTypeLabel(row.documentType);
  const number = row.documentNumber ?? '';
  const page = ledgerDocumentPage(row.documentType, row.documentId);
  if (page === null || !hasPermission(session, page.permission)) return `${label} ${number}`;
  return (
    <>
      {`${label} `}
      <Link className="underline underline-offset-4" to={page.to}>
        {number === '' ? 'Open' : number}
      </Link>
    </>
  );
}

const column = dataTableColumnHelper<StockLedgerRow>();

/** Columns in the item's unit. The `postingDate` id is the server's sort name. */
function ledgerColumns(item: Pick<DocumentItemRef, 'uomCode' | 'uomDecimals'>) {
  return column.columns([
    column.accessor('postingDate', {
      header: 'Date',
      cell: (info) => formatDate(info.getValue()),
    }),
    column.display({
      id: 'document',
      header: 'Document',
      cell: (info) => <LedgerDocumentCell row={info.row.original} />,
    }),
    column.accessor((row) => row.warehouse.name, { id: 'warehouse', header: 'Warehouse' }),
    column.accessor((row) => row.bin?.code ?? '', { id: 'bin', header: 'Bin' }),
    column.accessor('qtyIn', {
      header: 'In',
      cell: (info) => formatMovementQty(info.getValue(), item),
      meta: { align: 'end' },
    }),
    column.accessor('qtyOut', {
      header: 'Out',
      cell: (info) => formatMovementQty(info.getValue(), item),
      meta: { align: 'end' },
    }),
    column.accessor('balance', {
      header: 'Balance',
      cell: (info) => formatStockQty(info.getValue(), item),
      meta: { align: 'end' },
    }),
  ]);
}

/** Item (required), warehouse, bin and dates; shown above the table, or alone until an item is chosen. */
function LedgerFilters({ urlFilters }: { urlFilters: UrlFilters<LedgerFilterName> }) {
  return (
    <>
      <UrlFilterCombobox
        urlFilters={urlFilters}
        name="itemId"
        source={itemApi.options}
        placeholder="Choose an item"
      />
      <UrlFilterCombobox
        urlFilters={urlFilters}
        name="warehouseId"
        source={warehouseApi.options}
        placeholder="All warehouses"
      />
      <BinFilter urlFilters={urlFilters} />
      <DateRangeFilter urlFilters={urlFilters} />
    </>
  );
}

/** The item of the report and its balance before the first row. */
function LedgerSummary({
  answer,
  dateFrom,
}: {
  answer: StockLedgerAnswer;
  dateFrom: string | undefined;
}) {
  const { item } = answer;
  return (
    <Card>
      <CardContent>
        <DetailList>
          <DetailItem label="Item">{`${item.code} — ${item.name}`}</DetailItem>
          <DetailItem
            label={
              dateFrom === undefined ? 'Opening balance' : `Balance before ${formatDate(dateFrom)}`
            }
          >
            {formatStockQty(answer.openingBalance, item)}
          </DetailItem>
        </DetailList>
      </CardContent>
    </Card>
  );
}

/**
 * `/inventory/stock-ledger?itemId=&warehouseId=&dateFrom=&dateTo=`: every stock movement of one
 * item (in one warehouse, between two dates), oldest first, with the running balance. Nothing is
 * requested until an item is chosen.
 */
export function StockLedgerPage() {
  const { list, urlFilters, query, exportQuery } = useDocumentList(
    STOCK_LEDGER_LIST,
    STOCK_LEDGER_URL_FILTERS,
  );
  const { itemId, dateFrom } = urlFilters.values;
  const report = stockLedgerApi.useReport(itemId === undefined ? null : query);
  const exportExcel = stockLedgerApi.useExport();
  const answer = report.data;
  const uomCode = answer?.item.uomCode ?? '';
  const uomDecimals = answer?.item.uomDecimals ?? 3;
  const columns = useMemo(() => ledgerColumns({ uomCode, uomDecimals }), [uomCode, uomDecimals]);

  let body: ReactNode;
  if (itemId === undefined) {
    body = (
      <>
        <div className="flex flex-wrap items-center gap-2">
          <LedgerFilters urlFilters={urlFilters} />
        </div>
        <Card>
          <CardContent className="text-muted-foreground">
            Choose an item to see its stock movements and running balance.
          </CardContent>
        </Card>
      </>
    );
  } else {
    body = (
      <>
        {answer !== undefined && <LedgerSummary answer={answer} dateFrom={dateFrom} />}
        <DataTable
          columns={columns}
          list={list}
          query={report}
          hideSearch
          filters={<LedgerFilters urlFilters={urlFilters} />}
          hideStatusFilter
          emptyMessage="No stock movements for these filters."
        />
      </>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Stock ledger"
        description="Every stock movement of an item, with the balance after each one."
        actions={
          <Can permission="inventory.stockLedger.export">
            <Button
              variant="outline"
              disabled={itemId === undefined || exportExcel.isPending}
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
