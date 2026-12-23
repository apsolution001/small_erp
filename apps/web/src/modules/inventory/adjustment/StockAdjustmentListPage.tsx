import { ADJUSTMENT_REASONS, DOCUMENT_STATUSES } from '@erp/shared';
import { Download, Plus } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { dataTableColumnHelper } from '@/components/data-table/columns';
import { DataTable } from '@/components/data-table/DataTable';
import type { ListController } from '@/components/data-table/use-list-state';
import { formatDate } from '@/components/document/document-format';
import { POSTABLE_STATUS_KINDS } from '@/components/document/document-status';
import {
  DateRangeFilter,
  DocumentStatusFilter,
  UrlFilterCombobox,
} from '@/components/document/DocumentListFilters';
import { DocumentStatusBadge } from '@/components/document/DocumentStatusBadge';
import { useDocumentList } from '@/components/document/use-document-list';
import { FormAlert } from '@/core/forms/FormAlert';
import { recordOptions } from '@/core/forms/select-options';
import { serverFormErrors } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { Can } from '@/core/permissions/Can';
import { warehouseApi } from '@/modules/masters/warehouse/warehouse.api';
import {
  STOCK_ADJUSTMENT_LIST,
  STOCK_ADJUSTMENT_URL_FILTERS,
  stockAdjustmentApi,
  stockAdjustmentPaths,
  type StockAdjustmentRow,
} from './adjustment.api';

const column = dataTableColumnHelper<StockAdjustmentRow>();
// Column ids are the server's sort names (number, documentDate).
const COLUMNS = column.columns([
  column.accessor('number', {
    header: 'Number',
    cell: (info) => info.getValue() ?? 'Draft',
  }),
  column.accessor('documentDate', {
    header: 'Date',
    cell: (info) => formatDate(info.getValue()),
  }),
  column.accessor((adjustment) => adjustment.warehouse.name, {
    id: 'warehouse',
    header: 'Warehouse',
  }),
  column.accessor('reason', {
    header: 'Reason',
    cell: (info) => ADJUSTMENT_REASONS[info.getValue()],
  }),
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
]);

/** Radix Select has no empty value, so "every reason" is this sentinel (never sent to the API). */
const ALL_REASONS = 'all';
const REASON_OPTIONS = recordOptions(ADJUSTMENT_REASONS);

/** The Reason filter, kept in the URL as `?reason=DAMAGE`; options from the backend's fixed list. */
function ReasonFilter<S extends string>({ list }: { list: ListController<S> }) {
  return (
    <Select
      value={list.state.filters.reason ?? ALL_REASONS}
      onValueChange={(value) => {
        list.update({ filters: { reason: value === ALL_REASONS ? null : value } });
      }}
    >
      <SelectTrigger aria-label="Reason">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL_REASONS}>All reasons</SelectItem>
        {REASON_OPTIONS.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/**
 * `/inventory/adjustments`: stock adjustments, filtered by status, reason, warehouse and date,
 * sorted and paged.
 */
export function StockAdjustmentListPage() {
  const { list, urlFilters, query, exportQuery } = useDocumentList(
    STOCK_ADJUSTMENT_LIST,
    STOCK_ADJUSTMENT_URL_FILTERS,
  );
  const rows = stockAdjustmentApi.useList(query);
  const exportExcel = stockAdjustmentApi.useExport();

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Stock adjustments"
        description="Stock added or removed outside purchase and sales: damage, count differences, expiry."
        actions={
          <>
            <Can permission="inventory.adjustment.export">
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
            <Can permission="inventory.adjustment.create">
              <Button asChild>
                <Link to={stockAdjustmentPaths.create}>
                  <Plus />
                  New stock adjustment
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
        query={rows}
        rowHref={(adjustment) => stockAdjustmentPaths.view(adjustment.id)}
        searchPlaceholder="Search stock adjustments…"
        filters={
          <>
            <DocumentStatusFilter list={list} labels={DOCUMENT_STATUSES} />
            <ReasonFilter list={list} />
            <UrlFilterCombobox
              urlFilters={urlFilters}
              name="warehouseId"
              source={warehouseApi.options}
              placeholder="All warehouses"
            />
            <DateRangeFilter urlFilters={urlFilters} />
          </>
        }
        hideStatusFilter
        emptyMessage="No stock adjustments yet."
      />
    </div>
  );
}
