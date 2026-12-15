import { describe, expect, it } from 'vitest';
import {
  appendToLayout,
  collides,
  compactLayout,
  firstFreeSpot,
  layoutBottom,
  normalizeLayout,
  type DashboardGridItem,
} from './layout-geometry.js';
import { DASHBOARD_GRID, type WidgetSize } from './widget-definition.js';

const CARD: WidgetSize = { w: 3, h: 4, minW: 2, minH: 3, maxW: 6, maxH: 6 };
const LIST: WidgetSize = { w: 6, h: 7, minW: 3, minH: 5, maxW: 12, maxH: 14 };
const SIZES: Record<string, WidgetSize> = { a: CARD, b: CARD, c: LIST };
const sizeOf = (id: string) => SIZES[id];

const item = (i: string, x: number, y: number, w: number, h: number): DashboardGridItem => ({
  i,
  x,
  y,
  w,
  h,
});

function noOverlaps(items: readonly DashboardGridItem[]): boolean {
  return items.every((a, index) => items.slice(index + 1).every((b) => !collides(a, b)));
}

describe('collides / layoutBottom', () => {
  it('touching edges do not collide; sharing a cell does', () => {
    expect(collides(item('a', 0, 0, 3, 4), item('b', 3, 0, 3, 4))).toBe(false);
    expect(collides(item('a', 0, 0, 3, 4), item('b', 0, 4, 3, 4))).toBe(false);
    expect(collides(item('a', 0, 0, 3, 4), item('b', 2, 3, 3, 4))).toBe(true);
  });

  it('bottom is the lowest edge, 0 for nothing', () => {
    expect(layoutBottom([])).toBe(0);
    expect(layoutBottom([item('a', 0, 0, 3, 4), item('b', 3, 2, 3, 7)])).toBe(9);
  });
});

describe('compactLayout', () => {
  it('moves every item up as far as it can, keeping columns and sizes', () => {
    const packed = compactLayout([item('a', 0, 10, 3, 4), item('b', 3, 50, 6, 7)]);
    expect(packed).toEqual([item('a', 0, 0, 3, 4), item('b', 3, 0, 6, 7)]);
  });

  it('stacks an item under the one above it in the same columns', () => {
    const packed = compactLayout([item('a', 0, 0, 3, 4), item('b', 1, 20, 3, 4)]);
    expect(packed).toEqual([item('a', 0, 0, 3, 4), item('b', 1, 4, 3, 4)]);
  });

  it('separates overlapping items by moving the later one down', () => {
    const packed = compactLayout([item('a', 0, 0, 6, 4), item('b', 3, 0, 6, 4)]);
    expect(packed).toEqual([item('a', 0, 0, 6, 4), item('b', 3, 4, 6, 4)]);
    expect(noOverlaps(packed)).toBe(true);
  });

  it('returns the items in reading order (row, then column) and never mutates the input', () => {
    const input = [item('c', 6, 5, 3, 4), item('b', 3, 0, 3, 4), item('a', 0, 0, 3, 4)];
    const copy = input.map((entry) => ({ ...entry }));
    const packed = compactLayout(input);
    expect(packed.map((entry) => entry.i)).toEqual(['a', 'b', 'c']);
    expect(packed[2]).toEqual(item('c', 6, 0, 3, 4));
    expect(input).toEqual(copy);
  });

  it('treats a negative row as row 0', () => {
    expect(compactLayout([item('a', 0, -5, 3, 4)])).toEqual([item('a', 0, 0, 3, 4)]);
  });

  it('is idempotent', () => {
    const once = compactLayout([
      item('a', 0, 3, 3, 4),
      item('b', 2, 1, 4, 5),
      item('c', 0, 9, 12, 2),
    ]);
    expect(compactLayout(once)).toEqual(once);
    expect(noOverlaps(once)).toBe(true);
  });

  it('an empty layout stays empty', () => {
    expect(compactLayout([])).toEqual([]);
  });
});

describe('firstFreeSpot', () => {
  it('is the top-left corner of an empty grid', () => {
    expect(firstFreeSpot([], { w: 3, h: 4 })).toEqual({ x: 0, y: 0 });
  });

  it('fills the row left to right, then the first row where the box fits', () => {
    const row = [item('a', 0, 0, 3, 4), item('b', 3, 0, 3, 4), item('c', 6, 0, 3, 4)];
    expect(firstFreeSpot(row, { w: 3, h: 4 })).toEqual({ x: 9, y: 0 });
    // 6 wide does not fit in the 3 free columns of row 0: it goes below.
    expect(firstFreeSpot(row, { w: 6, h: 7 })).toEqual({ x: 0, y: 4 });
  });

  it('fills a gap between items', () => {
    const placed = [item('a', 0, 0, 3, 4), item('b', 6, 0, 6, 4)];
    expect(firstFreeSpot(placed, { w: 3, h: 4 })).toEqual({ x: 3, y: 0 });
  });

  it('a box wider than the grid is treated as full width', () => {
    expect(firstFreeSpot([item('a', 0, 0, 3, 4)], { w: 20, h: 2 })).toEqual({ x: 0, y: 4 });
  });

  it('honours a narrower column count', () => {
    expect(firstFreeSpot([item('a', 0, 0, 2, 1)], { w: 2, h: 1 }, 3)).toEqual({ x: 0, y: 1 });
  });
});

describe('appendToLayout', () => {
  it('adds the widget at its default size below everything, then packs', () => {
    const result = appendToLayout([item('a', 0, 0, 3, 4)], 'b', CARD);
    expect(result).toEqual([item('a', 0, 0, 3, 4), item('b', 0, 4, 3, 4)]);
  });
});

describe('normalizeLayout', () => {
  it('drops unknown ids, non-string ids and repeated widgets (first wins)', () => {
    const result = normalizeLayout(
      [
        { i: 'a', x: 0, y: 0, w: 3, h: 4 },
        { i: 'nope', x: 3, y: 0, w: 3, h: 4 },
        { i: 42, x: 3, y: 0, w: 3, h: 4 },
        { i: 'a', x: 6, y: 0, w: 3, h: 4 },
      ],
      sizeOf,
    );
    expect(result).toEqual([item('a', 0, 0, 3, 4)]);
  });

  it('brings sizes into the widget bounds and positions onto the grid', () => {
    const result = normalizeLayout(
      [
        { i: 'a', x: 0, y: 0, w: 1, h: 99 }, // w below minW 2, h above maxH 6
        { i: 'c', x: 11, y: 0, w: 40, h: 2 }, // w above the grid, h below minH 5, x past the edge
      ],
      sizeOf,
    );
    expect(result).toEqual([item('a', 0, 0, 2, 6), item('c', 0, 6, 12, 5)]);
  });

  it('pushes x left so the widget ends on the grid edge', () => {
    const [placed] = normalizeLayout([{ i: 'c', x: 10, y: 0, w: 6, h: 7 }], sizeOf);
    expect(placed).toEqual(item('c', 6, 0, 6, 7));
  });

  it('rounds fractions and replaces missing or non-finite numbers with defaults', () => {
    const result = normalizeLayout(
      [
        { i: 'a', x: 2.6, y: 0.4, w: 3.4, h: 4.5 },
        { i: 'b', x: Number.NaN, y: 'top', w: null, h: Number.POSITIVE_INFINITY },
      ],
      sizeOf,
    );
    // a: x 3, y 0, w 3, h 5 (4.5 rounds up). b: default size, x 0, y = maxY → packed under/next.
    expect(result[0]).toEqual(item('a', 3, 0, 3, 5));
    expect(result[1]).toEqual(item('b', 0, 0, 3, 4));
  });

  it('separates overlapping widgets and packs gaps', () => {
    const result = normalizeLayout(
      [
        { i: 'a', x: 0, y: 30, w: 3, h: 4 },
        { i: 'b', x: 0, y: 30, w: 3, h: 4 },
      ],
      sizeOf,
    );
    expect(result).toEqual([item('a', 0, 0, 3, 4), item('b', 0, 4, 3, 4)]);
  });

  it('clamps rows to the grid maximum and never returns a negative cell', () => {
    const result = normalizeLayout([{ i: 'a', x: -4, y: -9, w: 3, h: 4 }], sizeOf);
    expect(result).toEqual([item('a', 0, 0, 3, 4)]);
    const far = normalizeLayout([{ i: 'a', x: 0, y: 10_000, w: 3, h: 4 }], (id) =>
      id === 'a' ? CARD : undefined,
    );
    expect(far[0]?.y).toBe(0);
    expect(DASHBOARD_GRID.maxY).toBeGreaterThan(0);
  });

  it('an empty or all-unknown layout is empty', () => {
    expect(normalizeLayout([], sizeOf)).toEqual([]);
    expect(normalizeLayout([{ i: 'zzz' }], sizeOf)).toEqual([]);
  });
});
