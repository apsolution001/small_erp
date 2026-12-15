import { describe, expect, it } from 'vitest';
import {
  dashboardLayoutItemsSchema,
  resetDashboardLayoutRequestSchema,
  saveDashboardLayoutRequestSchema,
} from './layout.js';
import { presetLayout } from './presets.js';
import { DASHBOARD_WIDGET_IDS } from './widget-catalogue.js';
import { DASHBOARD_PRESET_IDS } from './widget-definition.js';

const card = (i: string, x: number, y: number, w = 3, h = 4) => ({ i, x, y, w, h });

function messages(input: unknown): string[] {
  const result = saveDashboardLayoutRequestSchema.safeParse({ items: input });
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
}

describe('dashboard layout schema', () => {
  it('accepts every preset layout and an empty layout', () => {
    for (const preset of DASHBOARD_PRESET_IDS) {
      expect(
        dashboardLayoutItemsSchema.safeParse(presetLayout(preset, DASHBOARD_WIDGET_IDS)).success,
      ).toBe(true);
    }
    expect(dashboardLayoutItemsSchema.safeParse([]).success).toBe(true);
  });

  it('accepts widgets side by side and stacked (touching is not overlapping)', () => {
    expect(
      messages([
        card('sales-this-month', 0, 0),
        card('receivables-outstanding', 3, 0),
        card('payables-outstanding', 0, 4),
      ]),
    ).toEqual([]);
  });

  it('rejects overlapping widgets', () => {
    expect(
      messages([card('sales-this-month', 0, 0), card('receivables-outstanding', 2, 3)]),
    ).toContain('Widgets overlap.');
  });

  it('rejects a widget placed twice', () => {
    expect(messages([card('sales-this-month', 0, 0), card('sales-this-month', 6, 0)])).toContain(
      'Widget placed twice.',
    );
  });

  it('rejects an unknown widget id', () => {
    expect(messages([card('no-such-widget', 0, 0)]).length).toBeGreaterThan(0);
  });

  it('rejects a widget past the grid edge (x + w > 12)', () => {
    expect(messages([card('sales-this-month', 10, 0, 3, 4)])).toContain(
      'Sales this month goes past the grid edge.',
    );
  });

  it('rejects sizes outside the widget bounds (card 2–6 wide, 3–6 tall)', () => {
    expect(messages([card('sales-this-month', 0, 0, 1, 4)])).toContain(
      'Sales this month is 2 to 6 columns wide.',
    );
    expect(messages([card('sales-this-month', 0, 0, 7, 4)])).toContain(
      'Sales this month is 2 to 6 columns wide.',
    );
    expect(messages([card('sales-this-month', 0, 0, 3, 2)])).toContain(
      'Sales this month is 3 to 6 rows tall.',
    );
    expect(messages([card('sales-this-month', 0, 0, 3, 7)])).toContain(
      'Sales this month is 3 to 6 rows tall.',
    );
  });

  it('rejects cells outside the grid and non-integers', () => {
    expect(messages([card('sales-this-month', -1, 0)]).length).toBeGreaterThan(0);
    expect(messages([card('sales-this-month', 12, 0)]).length).toBeGreaterThan(0);
    expect(messages([card('sales-this-month', 0, -1)]).length).toBeGreaterThan(0);
    expect(messages([card('sales-this-month', 0, 501)]).length).toBeGreaterThan(0);
    expect(messages([card('sales-this-month', 0, 0, 13, 4)]).length).toBeGreaterThan(0);
    expect(messages([card('sales-this-month', 0, 0, 3, 15)]).length).toBeGreaterThan(0);
    expect(messages([card('sales-this-month', 0.5, 0)]).length).toBeGreaterThan(0);
    expect(messages([{ i: 'sales-this-month', x: 0, y: 0, w: 3 }]).length).toBeGreaterThan(0);
  });

  it('rejects more items than there are widgets', () => {
    const tooMany = Array.from({ length: DASHBOARD_WIDGET_IDS.length + 1 }, (_, index) =>
      card('sales-this-month', 0, index * 4),
    );
    expect(messages(tooMany).length).toBeGreaterThan(0);
  });

  it('reset accepts only a known preset', () => {
    expect(resetDashboardLayoutRequestSchema.safeParse({ preset: 'sales' }).success).toBe(true);
    expect(resetDashboardLayoutRequestSchema.safeParse({ preset: 'boss' }).success).toBe(false);
    expect(resetDashboardLayoutRequestSchema.safeParse({}).success).toBe(false);
  });
});
