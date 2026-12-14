import { ALL_PERMISSIONS, PERMISSION_ACTIONS, SCREENS, type ScreenKey } from '@erp/shared';
import { describe, expect, it } from 'vitest';
import {
  ACTION_LABELS,
  columnState,
  gridColumns,
  gridGroups,
  isTicked,
  normalisePermissions,
  rowState,
  toggleCell,
  toggleColumn,
  toggleRow,
} from './permission-grid';

describe('grid layout from the registry', () => {
  it('has a row for every screen, each exactly once', () => {
    const screens = gridGroups().flatMap((group) => group.rows.map((row) => row.screen));
    expect([...screens].sort()).toEqual(Object.keys(SCREENS).sort());
  });

  it('groups screens by their menu group in menu order, with labels', () => {
    const groups = gridGroups();
    expect(groups.map((group) => group.label)).toEqual([
      'Masters',
      'CRM',
      'Sales',
      'Purchase',
      'Inventory',
      'Accounts',
      'Production',
      'Projects',
      'Settings',
    ]);
    for (const group of groups) {
      for (const row of group.rows) {
        expect(SCREENS[row.screen].group).toBe(group.id);
        expect(row.label).toBe(SCREENS[row.screen].label);
        expect(row.actions).toEqual(SCREENS[row.screen].actions);
      }
    }
  });

  it('has a column for every offered action, in registry order, each with a label', () => {
    expect(gridColumns()).toEqual([...PERMISSION_ACTIONS]);
    for (const action of gridColumns()) expect(ACTION_LABELS[action]).not.toBe('');
  });
});

describe('normalisePermissions', () => {
  it('keeps known keys once, in registry order, and drops unknown ones', () => {
    expect(
      normalisePermissions([
        'masters.uom.edit',
        'nope.view',
        'masters.uom.view',
        'masters.uom.edit',
      ]),
    ).toEqual(['masters.uom.view', 'masters.uom.edit']);
  });
});

describe('toggleCell', () => {
  it('ticking any action also ticks the screen View', () => {
    expect(toggleCell([], 'masters.item', 'edit', true)).toEqual([
      'masters.item.view',
      'masters.item.edit',
    ]);
  });

  it('ticking View alone ticks only View', () => {
    expect(toggleCell([], 'masters.item', 'view', true)).toEqual(['masters.item.view']);
  });

  it('unticking an action keeps View and the other actions', () => {
    const start = ['masters.item.view', 'masters.item.create', 'masters.item.edit'] as const;
    expect(toggleCell([...start], 'masters.item', 'create', false)).toEqual([
      'masters.item.view',
      'masters.item.edit',
    ]);
  });

  it('unticking View clears every action of that screen only', () => {
    const start = normalisePermissions([
      'masters.item.view',
      'masters.item.edit',
      'masters.item.export',
      'masters.uom.view',
      'masters.uom.edit',
    ]);
    expect(toggleCell(start, 'masters.item', 'view', false)).toEqual([
      'masters.uom.view',
      'masters.uom.edit',
    ]);
  });

  it('ignores an action the screen does not offer', () => {
    expect(toggleCell([], 'settings.roles', 'export', true)).toEqual([]);
  });

  it('does not change the given list', () => {
    const start = normalisePermissions(['masters.item.view']);
    toggleCell(start, 'masters.item', 'edit', true);
    expect(start).toEqual(['masters.item.view']);
  });
});

describe('toggleRow', () => {
  it('ticks every action the screen offers, and only those', () => {
    expect(toggleRow([], 'settings.roles', true)).toEqual([
      'settings.roles.view',
      'settings.roles.create',
      'settings.roles.edit',
      'settings.roles.deactivate',
    ]);
  });

  it('clears the whole screen and nothing else', () => {
    const start = normalisePermissions([
      ...toggleRow([], 'masters.uom', true),
      'masters.item.view',
    ]);
    expect(toggleRow(start, 'masters.uom', false)).toEqual(['masters.item.view']);
  });
});

describe('toggleColumn', () => {
  const offering = (action: string) =>
    (Object.keys(SCREENS) as ScreenKey[]).filter((screen) =>
      (SCREENS[screen].actions as readonly string[]).includes(action),
    );

  it('ticks the action on every screen that offers it, plus their View', () => {
    const next = toggleColumn([], 'export', true);
    for (const screen of offering('export')) {
      expect(isTicked(next, screen, 'export')).toBe(true);
      expect(isTicked(next, screen, 'view')).toBe(true);
    }
    expect(isTicked(next, 'settings.users', 'view')).toBe(false);
    expect(columnState(next, 'export')).toBe('all');
  });

  it('clearing a column keeps View and the other actions', () => {
    const next = toggleColumn([...ALL_PERMISSIONS], 'edit', false);
    expect(columnState(next, 'edit')).toBe('none');
    expect(columnState(next, 'view')).toBe('all');
    expect(columnState(next, 'create')).toBe('all');
  });

  it('clearing the View column clears everything', () => {
    expect(toggleColumn([...ALL_PERMISSIONS], 'view', false)).toEqual([]);
  });

  it('ticking the View column ticks only View', () => {
    const next = toggleColumn([], 'view', true);
    expect(next).toHaveLength(Object.keys(SCREENS).length);
    expect(next.every((key) => key.endsWith('.view'))).toBe(true);
  });
});

describe('row and column states', () => {
  it('reports none / some / all', () => {
    expect(rowState([], 'masters.company')).toBe('none');
    expect(rowState(['masters.company.view'], 'masters.company')).toBe('some');
    expect(rowState(['masters.company.view', 'masters.company.edit'], 'masters.company')).toBe(
      'all',
    );
    expect(columnState([...ALL_PERMISSIONS], 'import')).toBe('all');
    expect(columnState(['masters.uom.view'], 'view')).toBe('some');
  });
});
