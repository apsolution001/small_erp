/**
 * The permission tick-grid of a role: rows are the screens of the shared registry (`SCREENS`),
 * grouped by menu group; columns are the actions (`PERMISSION_ACTIONS`). A cell exists only where
 * the screen offers that action, so a new screen or action in the registry shows up here by itself.
 *
 * Tick rule (a screen without View can't be opened, so its other actions would be useless):
 * - ticking any action of a screen also ticks its View;
 * - unticking View clears every other action of that screen.
 *
 * Pure functions on a list of permission keys, unit-tested. Results are always unique and in
 * registry order (`ALL_PERMISSIONS`), the order the API stores them in.
 */
import {
  ALL_PERMISSIONS,
  PERMISSION_ACTIONS,
  SCREENS,
  type PermissionAction,
  type PermissionKey,
  type ScreenKey,
} from '@erp/shared';
import { MENU_GROUPS } from '@/core/layout/menu';

/** Column headings. Typed per action, so a new action in the registry must get its label here. */
export const ACTION_LABELS: Readonly<Record<PermissionAction, string>> = {
  view: 'View',
  create: 'Create',
  edit: 'Edit',
  deactivate: 'Deactivate',
  export: 'Export',
  import: 'Import',
  post: 'Post',
  cancel: 'Cancel',
  print: 'Print',
};

export interface GridRow {
  readonly screen: ScreenKey;
  readonly label: string;
  readonly actions: readonly PermissionAction[];
}

export interface GridGroup {
  readonly id: string;
  readonly label: string;
  readonly rows: readonly GridRow[];
}

/** Whether a "tick all" box is fully ticked, partly ticked or empty. */
export type TickState = 'all' | 'some' | 'none';

const SCREEN_KEYS = Object.keys(SCREENS) as ScreenKey[];

function actionsOf(screen: ScreenKey): readonly PermissionAction[] {
  return SCREENS[screen].actions;
}

function key(screen: ScreenKey, action: PermissionAction): PermissionKey {
  return `${screen}.${action}` as PermissionKey;
}

function offers(screen: ScreenKey, action: PermissionAction): boolean {
  return actionsOf(screen).includes(action);
}

/** The actions any screen offers, in `PERMISSION_ACTIONS` order: the grid's columns. */
export function gridColumns(): PermissionAction[] {
  return PERMISSION_ACTIONS.filter((action) =>
    SCREEN_KEYS.some((screen) => offers(screen, action)),
  );
}

/** The grid's rows by menu group, groups in menu order, screens in registry order. */
export function gridGroups(): GridGroup[] {
  return MENU_GROUPS.map((group) => ({
    id: group.id,
    label: group.label,
    rows: SCREEN_KEYS.filter((screen) => SCREENS[screen].group === group.id).map((screen) => ({
      screen,
      label: SCREENS[screen].label,
      actions: actionsOf(screen),
    })),
  })).filter((group) => group.rows.length > 0);
}

/** Unique keys, in registry order; unknown keys are dropped. */
export function normalisePermissions(keys: Iterable<string>): PermissionKey[] {
  const wanted = new Set(keys);
  return ALL_PERMISSIONS.filter((permission) => wanted.has(permission));
}

/** Ticks or unticks one cell, applying the View rule. */
export function toggleCell(
  selected: readonly PermissionKey[],
  screen: ScreenKey,
  action: PermissionAction,
  checked: boolean,
): PermissionKey[] {
  if (!offers(screen, action)) return normalisePermissions(selected);
  const next = new Set(selected);
  if (checked) {
    next.add(key(screen, action));
    next.add(key(screen, 'view'));
  } else if (action === 'view') {
    for (const each of actionsOf(screen)) next.delete(key(screen, each));
  } else {
    next.delete(key(screen, action));
  }
  return normalisePermissions(next);
}

/** Row "all": ticks every action of the screen, or clears them all. */
export function toggleRow(
  selected: readonly PermissionKey[],
  screen: ScreenKey,
  checked: boolean,
): PermissionKey[] {
  const next = new Set(selected);
  for (const action of actionsOf(screen)) {
    if (checked) next.add(key(screen, action));
    else next.delete(key(screen, action));
  }
  return normalisePermissions(next);
}

/**
 * Column "all": ticks the action on every screen that offers it (and their View), or clears it
 * everywhere (clearing View clears every screen's other actions too).
 */
export function toggleColumn(
  selected: readonly PermissionKey[],
  action: PermissionAction,
  checked: boolean,
): PermissionKey[] {
  return SCREEN_KEYS.filter((screen) => offers(screen, action)).reduce<PermissionKey[]>(
    (current, screen) => toggleCell(current, screen, action, checked),
    normalisePermissions(selected),
  );
}

function tickState(keys: readonly PermissionKey[], selected: ReadonlySet<string>): TickState {
  const ticked = keys.filter((each) => selected.has(each)).length;
  if (ticked === 0) return 'none';
  return ticked === keys.length ? 'all' : 'some';
}

/** How much of a screen's row is ticked. */
export function rowState(selected: readonly PermissionKey[], screen: ScreenKey): TickState {
  return tickState(
    actionsOf(screen).map((action) => key(screen, action)),
    new Set(selected),
  );
}

/** How much of an action's column is ticked (over the screens that offer it). */
export function columnState(
  selected: readonly PermissionKey[],
  action: PermissionAction,
): TickState {
  return tickState(
    SCREEN_KEYS.filter((screen) => offers(screen, action)).map((screen) => key(screen, action)),
    new Set(selected),
  );
}

/** Whether one cell is ticked. */
export function isTicked(
  selected: readonly PermissionKey[],
  screen: ScreenKey,
  action: PermissionAction,
): boolean {
  return selected.includes(key(screen, action));
}
