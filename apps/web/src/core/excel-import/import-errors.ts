/**
 * The error list of an Excel import preview, as the shared DataTable shows it: searched, sorted and
 * paged in the browser (the whole list is already in the preview answer). Plus reading a refused
 * import's answer back into a preview. Pure, so it is unit-tested without a browser.
 */
import { importRefusedDetailsSchema, type ImportPreview, type ImportRowError } from '@erp/shared';
import type { ListPage } from '@/components/data-table/DataTable';
import type { ListConfig, ListState } from '@/components/data-table/list-state';
import { isApiError } from '@/core/api/api-error';
import { serverFormErrors } from '@/core/forms/server-errors';

export type ImportErrorSort = 'row' | 'column';

export const IMPORT_ERRORS_LIST: ListConfig<ImportErrorSort> = { sortable: ['row', 'column'] };

/** One error with a stable id for the table (its position in the server's list). */
export interface ImportErrorRow extends ImportRowError {
  readonly id: string;
}

export function toErrorRows(preview: ImportPreview): ImportErrorRow[] {
  return preview.errors.map((error, index) => ({ ...error, id: String(index) }));
}

function matches(row: ImportErrorRow, q: string): boolean {
  if (q === '') return true;
  const needle = q.toLowerCase();
  return [row.row === null ? '' : String(row.row), row.column ?? '', row.message].some((text) =>
    text.toLowerCase().includes(needle),
  );
}

function compare(a: ImportErrorRow, b: ImportErrorRow, sort: ImportErrorSort): number {
  if (sort === 'row') return (a.row ?? 0) - (b.row ?? 0);
  return (a.column ?? '').localeCompare(b.column ?? '');
}

/** One page of the error list for the table's state (search, sort, page). */
export function errorPage(
  rows: readonly ImportErrorRow[],
  state: ListState<ImportErrorSort>,
): ListPage<ImportErrorRow> {
  const filtered = rows.filter((row) => matches(row, state.q));
  const { sort } = state;
  const sorted =
    sort === null
      ? filtered
      : [...filtered].sort((a, b) => {
          const order = compare(a, b, sort) || Number(a.id) - Number(b.id);
          return state.dir === 'desc' ? -order : order;
        });
  const start = (state.page - 1) * state.pageSize;
  return {
    items: sorted.slice(start, start + state.pageSize),
    total: sorted.length,
    page: state.page,
    pageSize: state.pageSize,
  };
}

/** The preview carried by a refused import (400 with `details.import`), or null. */
export function refusedPreview(error: unknown): ImportPreview | null {
  if (!isApiError(error) || error.code !== 'validation_failed') return null;
  const parsed = importRefusedDetailsSchema.safeParse(error.details);
  return parsed.success ? parsed.data.import : null;
}

/** What to show for a failed upload: the server's message on `file`, else its general one. */
export function uploadErrorMessage(error: unknown): string {
  const errors = serverFormErrors(error, { fields: ['file'] });
  return errors.fields.file ?? errors.form ?? '';
}
