/** Reading every page of a list for an export, and India times (pure). */
import { describe, expect, it } from 'vitest';
import { EXPORT_BATCH_SIZE } from '../../../core/list/list-page.js';
import { exportRows, indiaDateTime } from './export-rows.js';

const rowsOf = (count: number) => Array.from({ length: count }, (_, n) => ({ id: String(n) }));

describe('exportRows', () => {
  const pagesOf = (all: { id: string }[]) => (paging: { page: number; pageSize: number }) =>
    Promise.resolve({
      items: all.slice((paging.page - 1) * paging.pageSize, paging.page * paging.pageSize),
      total: all.length,
    });

  it('reads every page, in order, also when the last one is full', async () => {
    for (const count of [0, 3, EXPORT_BATCH_SIZE, EXPORT_BATCH_SIZE * 2 + 1]) {
      const all = rowsOf(count);
      expect(await exportRows(pagesOf(all))).toEqual(all);
    }
  });

  it('keeps a row once when a new one moved it to the next page', async () => {
    const all = rowsOf(EXPORT_BATCH_SIZE + 1);
    const moved = [{ id: 'new' }, ...all];
    const rows = await exportRows((paging) => pagesOf(paging.page === 1 ? all : moved)(paging));
    expect(rows).toEqual(all);
  });

  it('refuses more rows than one file may hold', async () => {
    await expect(exportRows(pagesOf(rowsOf(11)), 10)).rejects.toMatchObject({
      code: 'not_allowed',
    });
  });
});

describe('indiaDateTime', () => {
  it('writes India time, also over midnight; empty stays empty', () => {
    expect(indiaDateTime('2026-12-30T08:35:09.000Z')).toBe('2026-12-30 14:05:09');
    expect(indiaDateTime('2026-12-30T20:00:00.000Z')).toBe('2026-12-31 01:30:00');
    expect(indiaDateTime(null)).toBeNull();
  });
});
