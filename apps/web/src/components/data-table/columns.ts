/**
 * TanStack Table v9 setup shared by every list. v9 registers features per table: the DataTable uses
 * only column visibility (show/hide columns); paging and sorting are done by the server, driven by
 * the URL (`list-state.ts`), so no client row models are registered.
 *
 * A feature defines its columns once, at module level (columns must be stable):
 *
 *   const column = dataTableColumnHelper<Uom>();
 *   const COLUMNS = column.columns([
 *     column.accessor('code', { header: 'Code' }),
 *     column.accessor('decimals', { header: 'Decimals', meta: { align: 'end' } }),
 *   ]);
 *
 * The column id (the accessor key) is what the server sorts by, so it must match the list's
 * sortable names. `header` should be a plain string: it is also the label of the column menu.
 */
import {
  columnVisibilityFeature,
  createColumnHelper,
  metaHelper,
  tableFeatures,
  type ColumnDef,
  type RowData,
} from '@tanstack/react-table';

export interface DataTableColumnMeta {
  /** `end` right-aligns numbers and amounts. */
  readonly align?: 'start' | 'end';
}

export const dataTableFeatures = tableFeatures({
  columnVisibilityFeature,
  columnMeta: metaHelper<DataTableColumnMeta>(),
});

export type DataTableFeatures = typeof dataTableFeatures;

export type DataTableColumns<TData extends RowData> = readonly ColumnDef<
  DataTableFeatures,
  TData
>[];

export function dataTableColumnHelper<TData extends RowData>() {
  return createColumnHelper<DataTableFeatures, TData>();
}
