import { describe, expect, it } from 'vitest';
import { collides, compactLayout } from './layout-geometry.js';
import { defaultPreset, presetLayout, presetWidgets } from './presets.js';
import {
  allowedWidgets,
  DASHBOARD_WIDGET_IDS,
  DASHBOARD_WIDGETS,
  widgetPermission,
  type DashboardWidgetId,
} from './widget-catalogue.js';
import { DASHBOARD_GRID, DASHBOARD_PRESET_IDS } from './widget-definition.js';
import type { ScreenKey } from '../core/permissions.js';

const ALL = DASHBOARD_WIDGET_IDS;

/** The widgets a user with `<screen>.view` for exactly these screens may see. */
function seenWith(...screens: ScreenKey[]): DashboardWidgetId[] {
  const views = new Set<string>(screens.map((screen) => `${screen}.view`));
  return allowedWidgets((permission) => views.has(permission));
}

describe('widget catalogue', () => {
  it('has the 15 widgets, each keyed by its id and shown by its screen view', () => {
    expect(ALL).toHaveLength(15);
    for (const id of ALL) {
      expect(DASHBOARD_WIDGETS[id].id).toBe(id);
      expect(widgetPermission(id)).toBe(`${DASHBOARD_WIDGETS[id].screen}.view`);
      const { size } = DASHBOARD_WIDGETS[id];
      expect(size.minW).toBeLessThanOrEqual(size.w);
      expect(size.w).toBeLessThanOrEqual(size.maxW);
      expect(size.maxW).toBeLessThanOrEqual(DASHBOARD_GRID.cols);
      expect(size.minH).toBeLessThanOrEqual(size.h);
      expect(size.h).toBeLessThanOrEqual(size.maxH);
      expect(DASHBOARD_WIDGETS[id].presets.length).toBeGreaterThan(0);
    }
  });

  it('allowedWidgets keeps catalogue order and only permitted widgets', () => {
    expect(allowedWidgets(() => true)).toEqual(ALL);
    expect(allowedWidgets(() => false)).toEqual([]);
    expect(seenWith('accounts.outstanding')).toEqual([
      'receivables-outstanding',
      'payables-outstanding',
    ]);
  });
});

describe('presetWidgets / presetLayout', () => {
  it('owner places cards first, then charts, then lists, in catalogue order within a kind', () => {
    expect(presetWidgets('owner', ALL)).toEqual([
      'sales-this-month',
      'receivables-outstanding',
      'payables-outstanding',
      'low-stock-count',
      'purchase-this-month',
      'sales-last-6-months',
      'pipeline',
      'pending-purchase-orders',
      'pending-sales-orders',
    ]);
  });

  it('owner layout puts each widget in the first free spot at its default size', () => {
    expect(presetLayout('owner', ALL)).toEqual([
      { i: 'sales-this-month', x: 0, y: 0, w: 3, h: 4 },
      { i: 'receivables-outstanding', x: 3, y: 0, w: 3, h: 4 },
      { i: 'payables-outstanding', x: 6, y: 0, w: 3, h: 4 },
      { i: 'low-stock-count', x: 9, y: 0, w: 3, h: 4 },
      { i: 'purchase-this-month', x: 0, y: 4, w: 3, h: 4 },
      { i: 'sales-last-6-months', x: 3, y: 4, w: 6, h: 7 },
      { i: 'pipeline', x: 0, y: 11, w: 6, h: 7 },
      { i: 'pending-purchase-orders', x: 6, y: 11, w: 6, h: 7 },
      { i: 'pending-sales-orders', x: 0, y: 18, w: 6, h: 7 },
    ]);
  });

  it('a preset places only widgets the user may see', () => {
    const allowed = seenWith('sales.invoice');
    expect(presetLayout('owner', allowed).map((entry) => entry.i)).toEqual([
      'sales-this-month',
      'sales-last-6-months',
    ]);
    expect(presetLayout('store', allowed)).toEqual([]);
  });

  it.each(DASHBOARD_PRESET_IDS)(
    'preset %s: no overlaps, on the grid, each widget once, already packed',
    (preset) => {
      const layout = presetLayout(preset, ALL);
      expect(layout.length).toBeGreaterThan(0);
      expect(new Set(layout.map((entry) => entry.i)).size).toBe(layout.length);
      layout.forEach((a, index) => {
        expect(a.x).toBeGreaterThanOrEqual(0);
        expect(a.x + a.w).toBeLessThanOrEqual(DASHBOARD_GRID.cols);
        for (const b of layout.slice(index + 1)) expect(collides(a, b)).toBe(false);
      });
      // The server normalizes (packs) a saved layout: the preset must survive that unchanged,
      // or a user's first save would move widgets they never touched.
      const sortKey = (entry: { y: number; x: number }) => entry.y * 100 + entry.x;
      const sorted = [...layout].sort((a, b) => sortKey(a) - sortKey(b));
      expect(compactLayout(layout)).toEqual(sorted);
    },
  );
});

describe('defaultPreset', () => {
  it('everything visible → owner (most widgets)', () => {
    expect(defaultPreset(ALL)).toBe('owner');
  });

  it('nothing visible → owner (first preset)', () => {
    expect(defaultPreset([])).toBe('owner');
  });

  it('a sales user → sales', () => {
    expect(
      defaultPreset(
        seenWith(
          'sales.invoice',
          'sales.order',
          'sales.deliveryChallan',
          'sales.quotation',
          'crm.followUp',
          'crm.opportunity',
        ),
      ),
    ).toBe('sales');
  });

  it('a store user → store', () => {
    expect(
      defaultPreset(
        seenWith(
          'inventory.lowStock',
          'inventory.stockTransfer',
          'purchase.order',
          'purchase.receipt',
          'sales.deliveryChallan',
        ),
      ),
    ).toBe('store');
  });

  it('a production user → production', () => {
    expect(defaultPreset(seenWith('production.dailyProduction', 'inventory.lowStock'))).toBe(
      'production',
    );
  });

  it('a tie goes to owner (accounts user: owner and accounts both place 3)', () => {
    const allowed = seenWith('accounts.outstanding', 'purchase.bill');
    expect(presetWidgets('owner', allowed)).toHaveLength(3);
    expect(presetWidgets('accounts', allowed)).toHaveLength(3);
    expect(defaultPreset(allowed)).toBe('owner');
  });

  it('an accounts user who also sees sales invoices → owner (5 against accounts 4)', () => {
    expect(defaultPreset(seenWith('sales.invoice', 'accounts.outstanding', 'purchase.bill'))).toBe(
      'owner',
    );
  });

  it('a tie of three (only low stock) goes to owner', () => {
    expect(defaultPreset(seenWith('inventory.lowStock'))).toBe('owner');
  });
});
