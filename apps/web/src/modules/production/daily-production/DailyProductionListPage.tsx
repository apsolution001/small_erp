import { DOCUMENT_STATUSES, type DailyProductionRow } from '@erp/shared';
import { Copy, Download, Plus } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import { DataTable } from '@/components/data-table/DataTable';
import { formatDate, formatQuantity } from '@/components/document/document-format';
import { POSTABLE_STATUS_KINDS } from '@/components/document/document-status';
import {
  DateRangeFilter,
  DocumentStatusFilter,
  UrlFilterCombobox,
} from '@/components/document/DocumentListFilters';
import { DocumentStatusBadge } from '@/components/document/DocumentStatusBadge';
import { useDocumentList } from '@/components/document/use-document-list';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { Can } from '@/core/permissions/Can';
import { itemApi } from '@/modules/masters/item/item.api';
import { ProductionTemplatesButton } from './components/ProductionTemplatesButton';
import {
  DAILY_PRODUCTION_LIST,
  DAILY_PRODUCTION_URL_FILTERS,
  dailyProductionApi,
  dailyProductionPaths,
} from './daily-production.api';

/** `FG-01 Bracket — 120 NOS` per finished good (skill: the list shows FG items and quantities). */
function FinishedGoodsCell({ row }: { row: DailyProductionRow }) {
  return (
    <div className="flex flex-col">
      {row.finishedGoods.map((line, index) => (
        <span key={`${line.item.id}-${String(index)}`}>
          {`${line.item.code} ${line.item.name} — ${formatQuantity(line.qty, line.item.uomDecimals)} ${line.item.uomCode}`}
        </span>
      ))}
    </div>
  );
}

/** Copy to New from the list. The row itself opens the View page, so the click stops here. */
function CopyToNewCell({ row }: { row: DailyProductionRow }) {
  return (
    <Can permission="production.dailyProduction.create">
      <Button
        variant="outline"
        size="sm"
        asChild
        onClick={(event) => {
          event.stopPropagation();
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
        }}
      >
        <Link
          to={dailyProductionPaths.copy(row.id)}
          aria-label={`Copy ${row.number ?? 'draft'} to new`}
        >
          <Copy />
          Copy to New
        </Link>
      </Button>
    </Can>
  );
}

const column = dataTableColumnHelper<DailyProductionRow>();
// Column ids of sortable columns are the server's sort names (number, documentDate).
const COLUMNS = column.columns([
  column.accessor('documentDate', {
    header: 'Date',
    cell: (info) => formatDate(info.getValue()),
  }),
  column.accessor('number', {
    header: 'Number',
    cell: (info) => info.getValue() ?? 'Draft',
  }),
  column.display({
    id: 'finishedGoods',
    header: 'Finished goods',
    cell: (info) => <FinishedGoodsCell row={info.row.original} />,
  }),
  column.accessor(
    (entry) => [...new Set(entry.finishedGoods.map((line) => line.warehouse.name))].join(', '),
    { id: 'fgWarehouse', header: 'Warehouse' },
  ),
  column.accessor('shift', { header: 'Shift', cell: (info) => info.getValue()?.name ?? '' }),
  column.accessor('status', {
    header: 'Status',
    cell: (info) => (
      <DocumentStatusBadge
        status={info.getValue()}
        labels={DOCUMENT_STATUSES}
        kinds={POSTABLE_STATUS_KINDS}
      />
    ),
  }),
  column.display({
    id: 'copy',
    header: () => <span className="sr-only">Copy to New</span>,
    cell: (info) => <CopyToNewCell row={info.row.original} />,
  }),
]);

/**
 * `/production/daily-production`: production entries with what was made, filtered by status, item
 * (on any line) and date, sorted and paged; each row offers Copy to New.
 */
export function DailyProductionListPage() {
  const { list, urlFilters, query, exportQuery } = useDocumentList(
    DAILY_PRODUCTION_LIST,
    DAILY_PRODUCTION_URL_FILTERS,
  );
  const rows = dailyProductionApi.useList(query);
  const exportExcel = dailyProductionApi.useExport();

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Daily production"
        description="Finished goods made, raw material used and scrap, per day or shift."
        actions={
          <>
            <Can permission="production.dailyProduction.export">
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
            <Can permission="production.dailyProduction.create">
              <Button asChild>
                <Link to={dailyProductionPaths.create}>
                  <Plus />
                  New production entry
                </Link>
              </Button>
              <ProductionTemplatesButton />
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
        query={rows}
        rowHref={(entry) => dailyProductionPaths.view(entry.id)}
        searchPlaceholder="Search by number…"
        filters={
          <>
            <DocumentStatusFilter list={list} labels={DOCUMENT_STATUSES} />
            <UrlFilterCombobox
              urlFilters={urlFilters}
              name="itemId"
              source={itemApi.options}
              placeholder="All items"
            />
            <DateRangeFilter urlFilters={urlFilters} />
          </>
        }
        hideStatusFilter
        emptyMessage="No production entries yet."
      />
    </div>
  );
}
