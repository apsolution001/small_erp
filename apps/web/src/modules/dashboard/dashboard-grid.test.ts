import { DASHBOARD_WIDGETS, type DashboardGridItem, type DashboardWidgetId } from '@erp/shared';
import type { Layout } from 'react-grid-layout';
import { describe, expect, it } from 'vitest';
import {
  fromGridLayout,
  GAP_PX,
  GRID_CONFIG,
  readingOrder,
  ROW_HEIGHT_PX,
  sameItems,
  toGridLayout,
  widgetHeightPx,
} from './dashboard-grid';

const salesCard: DashboardGridItem<DashboardWidgetId> = {
  i: 'sales-this-month',
  x: 0,
  y: 0,
  w: 3,
  h: 4,
};
const pipelineChart: DashboardGridItem<DashboardWidgetId> = {
  i: 'pipeline',
  x: 3,
  y: 0,
  w: 6,
  h: 7,
};
const items = [salesCard, pipelineChart];

describe('dashboard grid conversions', () => {
  it('toGridLayout adds each widget size bounds and keeps the box', () => {
    const card = DASHBOARD_WIDGETS['sales-this-month'].size;
    const chart = DASHBOARD_WIDGETS.pipeline.size;
    expect(toGridLayout(items)).toEqual([
      { ...salesCard, minW: card.minW, maxW: card.maxW, minH: card.minH, maxH: card.maxH },
      { ...pipelineChart, minW: chart.minW, maxW: chart.maxW, minH: chart.minH, maxH: chart.maxH },
    ]);
  });

  it('fromGridLayout keeps only known widgets and only the box', () => {
    const layout = [
      ...toGridLayout(items).map((entry) => ({ ...entry, moved: true, static: false })),
      { i: 'not-a-widget', x: 0, y: 9, w: 2, h: 2 },
    ] as unknown as Layout;
    expect(fromGridLayout(layout)).toEqual(items);
  });

  it('round trip is lossless', () => {
    expect(fromGridLayout(toGridLayout(items))).toEqual(items);
  });

  it('sameItems ignores order but not boxes or count', () => {
    expect(sameItems(items, [...items].reverse())).toBe(true);
    expect(sameItems(items, [salesCard])).toBe(false);
    expect(sameItems(items, [salesCard, { ...pipelineChart, y: 1 }])).toBe(false);
    expect(sameItems([], [])).toBe(true);
  });

  it('widgetHeightPx counts the gaps between rows', () => {
    expect(widgetHeightPx(1)).toBe(ROW_HEIGHT_PX);
    expect(widgetHeightPx(4)).toBe(4 * ROW_HEIGHT_PX + 3 * GAP_PX);
  });

  it('readingOrder is top to bottom, then left to right, without mutating', () => {
    const input = [
      { i: 'c', x: 6, y: 4, w: 3, h: 4 },
      { i: 'b', x: 3, y: 0, w: 3, h: 4 },
      { i: 'a', x: 0, y: 0, w: 3, h: 4 },
      { i: 'd', x: 0, y: 4, w: 3, h: 4 },
    ];
    expect(readingOrder(input).map((entry) => entry.i)).toEqual(['a', 'b', 'd', 'c']);
    expect(input[0]?.i).toBe('c');
  });

  it('the grid has 12 columns and no outer padding', () => {
    expect(GRID_CONFIG.cols).toBe(12);
    expect(GRID_CONFIG.containerPadding).toEqual([0, 0]);
  });
});
