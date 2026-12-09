import { describe, expect, it } from 'vitest';
import {
  applyListChange,
  defaultListState,
  isFiltered,
  nextSort,
  pageCount,
  parseListState,
  toListQuery,
  writeListState,
  type ListConfig,
  type ListState,
} from './list-state';

type Sort = 'code' | 'name' | 'itemType';
const CONFIG: ListConfig<Sort> = {
  sortable: ['code', 'name', 'itemType'],
  filters: { itemType: ['RM', 'FG', 'SCRAP'] },
};

const parse = (search: string) => parseListState(new URLSearchParams(search), CONFIG);
const write = (state: ListState<Sort>, base?: string) =>
  writeListState(state, CONFIG, new URLSearchParams(base)).toString();

describe('parseListState', () => {
  it('gives the defaults for an empty URL: page 1, 50 rows, active, unsorted', () => {
    expect(parse('')).toEqual(defaultListState());
    expect(parse('')).toEqual({
      page: 1,
      pageSize: 50,
      q: '',
      sort: null,
      dir: 'asc',
      status: 'active',
      filters: {},
    });
  });

  it('reads every part of a full URL', () => {
    expect(
      parse('page=3&pageSize=200&q=%20steel%20&sort=name&dir=desc&status=all&itemType=FG'),
    ).toEqual({
      page: 3,
      pageSize: 200,
      q: 'steel',
      sort: 'name',
      dir: 'desc',
      status: 'all',
      filters: { itemType: 'FG' },
    });
  });

  it.each([
    ['page=0', { page: 1 }],
    ['page=-2', { page: 1 }],
    ['page=abc', { page: 1 }],
    ['page=1.5', { page: 1 }],
    ['page=99999999', { page: 1 }],
    ['pageSize=75', { pageSize: 50 }],
    ['pageSize=500', { pageSize: 50 }],
    ['sort=password', { sort: null }],
    ['dir=desc', { dir: 'asc' }],
    ['sort=code&dir=sideways', { sort: 'code', dir: 'asc' }],
    ['status=deleted', { status: 'active' }],
    ['itemType=GOLD', { filters: {} }],
    ['other=1', {}],
  ])('falls back field by field for the bad value %j', (search, expected) => {
    expect(parse(search)).toEqual({ ...defaultListState(), ...expected });
  });

  it('keeps good values next to a bad one', () => {
    expect(parse('page=2&pageSize=999&q=rod')).toMatchObject({ page: 2, pageSize: 50, q: 'rod' });
  });

  it('caps the search at 100 characters', () => {
    expect(parse(`q=${'a'.repeat(150)}`).q).toHaveLength(100);
  });
});

describe('writeListState', () => {
  it('leaves every default out of the URL', () => {
    expect(write(defaultListState())).toBe('');
  });

  it('writes the non-default values', () => {
    const state: ListState<Sort> = {
      page: 2,
      pageSize: 100,
      q: 'a b',
      sort: 'code',
      dir: 'desc',
      status: 'inactive',
      filters: { itemType: 'RM' },
    };
    expect(write(state)).toBe(
      'page=2&pageSize=100&q=a+b&sort=code&dir=desc&status=inactive&itemType=RM',
    );
  });

  it('writes no dir without a sort, and no asc', () => {
    expect(write({ ...defaultListState<Sort>(), dir: 'desc' })).toBe('');
    expect(write({ ...defaultListState<Sort>(), sort: 'name', dir: 'asc' })).toBe('sort=name');
  });

  it('keeps params that are not part of the list, replaces the list ones', () => {
    expect(write({ ...defaultListState<Sort>(), page: 4 }, 'tab=stock&page=9&q=old')).toBe(
      'tab=stock&page=4',
    );
  });

  it('drops filters the list does not know', () => {
    expect(write({ ...defaultListState<Sort>(), filters: { secret: 'x' } })).toBe('');
  });

  it('round-trips: parse(write(state)) is the state', () => {
    const state: ListState<Sort> = {
      page: 7,
      pageSize: 200,
      q: 'steel rod',
      sort: 'itemType',
      dir: 'desc',
      status: 'all',
      filters: { itemType: 'SCRAP' },
    };
    expect(parseListState(writeListState(state, CONFIG), CONFIG)).toEqual(state);
  });
});

describe('applyListChange', () => {
  const onPage5: ListState<Sort> = { ...defaultListState<Sort>(), page: 5, q: 'rod' };

  it('changes the page alone', () => {
    expect(applyListChange(onPage5, { page: 6 })).toEqual({ ...onPage5, page: 6 });
  });

  it.each([
    [{ q: 'bar' }],
    [{ status: 'all' as const }],
    [{ pageSize: 100 }],
    [{ sort: 'name' as const, dir: 'desc' as const }],
    [{ filters: { itemType: 'FG' } }],
  ])('goes back to page 1 when %j changes', (change) => {
    expect(applyListChange(onPage5, change).page).toBe(1);
  });

  it('trims the search', () => {
    expect(applyListChange(onPage5, { q: '  bar ' }).q).toBe('bar');
  });

  it('sets and clears filters', () => {
    const filtered = applyListChange(onPage5, { filters: { itemType: 'FG' } });
    expect(filtered.filters).toEqual({ itemType: 'FG' });
    expect(applyListChange(filtered, { filters: { itemType: null } }).filters).toEqual({});
    expect(applyListChange(filtered, { filters: { itemType: '' } }).filters).toEqual({});
  });
});

describe('nextSort', () => {
  it('cycles a column: ascending → descending → off', () => {
    expect(nextSort({ sort: null, dir: 'asc' }, 'code')).toEqual({ sort: 'code', dir: 'asc' });
    expect(nextSort({ sort: 'code', dir: 'asc' }, 'code')).toEqual({ sort: 'code', dir: 'desc' });
    expect(nextSort({ sort: 'code', dir: 'desc' }, 'code')).toEqual({ sort: null, dir: 'asc' });
  });

  it('starts ascending on another column', () => {
    expect(nextSort({ sort: 'code', dir: 'desc' }, 'name')).toEqual({ sort: 'name', dir: 'asc' });
  });
});

describe('toListQuery', () => {
  it('is the API query: paging, active by default, empty parts left out', () => {
    expect(toListQuery(defaultListState())).toEqual({
      q: undefined,
      sort: undefined,
      dir: undefined,
      status: 'active',
      page: 1,
      pageSize: 50,
    });
  });

  it('carries sort, search and filters', () => {
    const state: ListState = {
      ...defaultListState(),
      q: 'rod',
      sort: 'name',
      dir: 'desc',
      filters: { itemType: 'FG' },
    };
    expect(toListQuery(state)).toMatchObject({
      q: 'rod',
      sort: 'name',
      dir: 'desc',
      itemType: 'FG',
    });
  });

  it('has no paging for the export', () => {
    const query = toListQuery({ ...defaultListState(), page: 3 }, { paging: false });
    expect(query).not.toHaveProperty('page');
    expect(query).not.toHaveProperty('pageSize');
  });
});

describe('isFiltered and pageCount', () => {
  it('knows when search, status or a filter narrows the list', () => {
    expect(isFiltered(defaultListState())).toBe(false);
    expect(isFiltered({ ...defaultListState(), page: 3, sort: 'code' })).toBe(false);
    expect(isFiltered({ ...defaultListState(), q: 'x' })).toBe(true);
    expect(isFiltered({ ...defaultListState(), status: 'all' })).toBe(true);
    expect(isFiltered({ ...defaultListState(), filters: { a: 'b' } })).toBe(true);
  });

  it.each([
    [0, 50, 1],
    [1, 50, 1],
    [50, 50, 1],
    [51, 50, 2],
    [401, 200, 3],
  ])('%i rows of %i per page → %i pages', (total, size, pages) => {
    expect(pageCount(total, size)).toBe(pages);
  });
});
