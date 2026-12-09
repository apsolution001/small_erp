/**
 * The permission registry: every screen and the actions it offers. A permission key is
 * `<screen>.<action>`, e.g. `masters.item.create`. The API checks it on every route; the web app
 * uses the same keys to show menu entries and buttons.
 *
 * Owner decision (2026-12-09): actions depend on the module. Masters offer view, create, edit,
 * deactivate, export and bulk import; documents (later) add their own, such as cancel and print.
 * A new screen adds one entry here; nothing else hard-codes permission keys.
 */
import { z } from 'zod';

export const PERMISSION_ACTIONS = [
  'view',
  'create',
  'edit',
  'deactivate',
  'export',
  'import',
] as const;
export type PermissionAction = (typeof PERMISSION_ACTIONS)[number];

const MASTER_ACTIONS = [
  'view',
  'create',
  'edit',
  'deactivate',
  'export',
  'import',
] as const satisfies readonly PermissionAction[];

export interface ScreenDefinition {
  /** Menu group the screen belongs to. */
  readonly group: 'masters' | 'crm' | 'settings';
  readonly label: string;
  readonly actions: readonly PermissionAction[];
}

export const SCREENS = {
  'masters.company': {
    group: 'settings',
    label: 'Company settings',
    actions: ['view', 'edit'],
  },
  'masters.customer': { group: 'masters', label: 'Customers', actions: MASTER_ACTIONS },
  'masters.supplier': { group: 'masters', label: 'Suppliers', actions: MASTER_ACTIONS },
  'masters.item': { group: 'masters', label: 'Items', actions: MASTER_ACTIONS },
  'masters.uom': { group: 'masters', label: 'Units (UOM)', actions: MASTER_ACTIONS },
  'masters.warehouse': { group: 'masters', label: 'Warehouses', actions: MASTER_ACTIONS },
  'masters.paymentTerm': { group: 'masters', label: 'Payment terms', actions: MASTER_ACTIONS },
  'crm.lead': { group: 'crm', label: 'Leads', actions: ['view', 'create', 'edit', 'export'] },
  'crm.contact': {
    group: 'crm',
    label: 'Contacts',
    actions: ['view', 'create', 'edit', 'deactivate', 'export'],
  },
  'crm.followUp': {
    group: 'crm',
    label: 'Follow-ups',
    actions: ['view', 'create', 'edit', 'export'],
  },
  'crm.opportunity': {
    group: 'crm',
    label: 'Opportunities',
    actions: ['view', 'create', 'edit', 'export'],
  },
  'settings.users': {
    group: 'settings',
    label: 'Users',
    actions: ['view', 'create', 'edit', 'deactivate'],
  },
  'settings.roles': {
    group: 'settings',
    label: 'Roles',
    actions: ['view', 'create', 'edit', 'deactivate'],
  },
} as const satisfies Record<string, ScreenDefinition>;

export type ScreenKey = keyof typeof SCREENS;

type ActionsOf<K extends ScreenKey> = (typeof SCREENS)[K]['actions'][number];
export type PermissionKey = { [K in ScreenKey]: `${K}.${ActionsOf<K>}` }[ScreenKey];

/** Every permission key in the registry, in registry order. */
export const ALL_PERMISSIONS: readonly PermissionKey[] = Object.entries(SCREENS).flatMap(
  ([screen, def]) => def.actions.map((action) => `${screen}.${action}` as PermissionKey),
);

export function permissionKey<K extends ScreenKey>(screen: K, action: ActionsOf<K>): PermissionKey {
  return `${screen}.${action}` as PermissionKey;
}

const ALL_PERMISSION_SET: ReadonlySet<string> = new Set(ALL_PERMISSIONS);

export const permissionKeySchema = z
  .string()
  .refine((value): value is PermissionKey => ALL_PERMISSION_SET.has(value), {
    error: 'Unknown permission.',
  });

/**
 * Default roles every new company gets at sign-up. Admin always has every permission and can't be
 * edited or removed; Manager and Staff are starting points the company admin can change.
 */
export const DEFAULT_ROLES = {
  admin: { name: 'Admin', permissions: 'all' },
  manager: {
    name: 'Manager',
    permissions: ALL_PERMISSIONS.filter((key) => !key.startsWith('settings.')),
  },
  staff: {
    name: 'Staff',
    permissions: ALL_PERMISSIONS.filter(
      (key) => key.startsWith('masters.') && (key.endsWith('.view') || key.endsWith('.create')),
    ),
  },
} as const;
