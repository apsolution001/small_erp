import { leadListQuerySchema } from '@erp/shared';
import { describe, expect, it } from 'vitest';
import { applyListChange, defaultListState } from '@/components/data-table/list-state';
import { isIsoDate, isUuid, readUrlFilters, toWorkListQuery, writeUrlFilters } from './work-list';

const USER_ID = '2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d';

describe('toWorkListQuery', () => {
  it('never sends the master active filter, which CRM lists do not have', () => {
    const query = toWorkListQuery(defaultListState());
    expect(query).not.toHaveProperty('status');
    expect(query).toMatchObject({ page: 1, pageSize: 50 });
    // The API's own query schema accepts it.
    expect(leadListQuerySchema.safeParse(query).success).toBe(true);
  });

  it('sends the record status filter, extra filters, and leaves out empty ones', () => {
    const state = applyListChange(defaultListState(), { filters: { status: 'NEW' } });
    const query = toWorkListQuery(state, { assignedToId: USER_ID, leadId: undefined, q: '' });
    expect(query).toMatchObject({ status: 'NEW', assignedToId: USER_ID });
    expect(query).not.toHaveProperty('leadId');
    expect(leadListQuerySchema.safeParse(query).success).toBe(true);
  });

  it('drops paging for the Excel export', () => {
    const query = toWorkListQuery(defaultListState(), {}, { paging: false });
    expect(query).not.toHaveProperty('page');
    expect(query).not.toHaveProperty('pageSize');
  });
});

describe('URL filters', () => {
  const spec = { assignedToId: isUuid, dueFrom: isIsoDate };

  it('keeps only values that pass their check', () => {
    const params = new URLSearchParams({
      assignedToId: USER_ID,
      dueFrom: '2026-13-45',
      other: 'x',
    });
    expect(readUrlFilters(params, spec)).toEqual({ assignedToId: USER_ID });
  });

  it('sets and clears filters, keeps other params and goes back to page 1', () => {
    const current = new URLSearchParams({ page: '3', q: 'amit', dueFrom: '2026-12-01' });
    const next = writeUrlFilters(current, { assignedToId: USER_ID, dueFrom: null });
    expect(next.get('assignedToId')).toBe(USER_ID);
    expect(next.has('dueFrom')).toBe(false);
    expect(next.has('page')).toBe(false);
    expect(next.get('q')).toBe('amit');
    expect(writeUrlFilters(next, { assignedToId: '' }).has('assignedToId')).toBe(false);
  });
});
