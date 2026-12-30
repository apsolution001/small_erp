/** Every row of a master admin list for its Excel export, read page by page through the list. */
import { PLATFORM_EXPORT_MAX_ROWS } from '@erp/shared';
import { AppError } from '../../../core/http/app-error.js';
import { EXPORT_BATCH_SIZE } from '../../../core/list/list-page.js';

interface Page<T> {
  items: readonly T[];
  total: number;
}

/**
 * All rows in list order. A row added while the pages are read moves the later ones down, so one
 * can come twice: kept once, by id. Too many rows is refused instead of cut off.
 */
export async function exportRows<T extends { id: string }>(
  fetchPage: (paging: { page: number; pageSize: number }) => Promise<Page<T>>,
  maxRows = PLATFORM_EXPORT_MAX_ROWS,
): Promise<T[]> {
  const rows = new Map<string, T>();
  for (let page = 1; ; page += 1) {
    const { items, total } = await fetchPage({ page, pageSize: EXPORT_BATCH_SIZE });
    if (total > maxRows) {
      throw new AppError(
        'not_allowed',
        `This export has ${total.toLocaleString('en-IN')} rows; at most ${maxRows.toLocaleString('en-IN')} fit in one file. Use the filters to choose fewer rows.`,
      );
    }
    for (const item of items) if (!rows.has(item.id)) rows.set(item.id, item);
    if (items.length < EXPORT_BATCH_SIZE) return [...rows.values()];
  }
}

const INDIA_DATE_TIME = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Kolkata',
  dateStyle: 'short',
  timeStyle: 'medium',
});

/** `2026-12-30 14:05:09` in India time; null stays empty. */
export function indiaDateTime(iso: string | null): string | null {
  return iso === null ? null : INDIA_DATE_TIME.format(new Date(iso));
}
