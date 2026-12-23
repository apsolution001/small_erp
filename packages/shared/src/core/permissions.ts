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
  // Documents: post (assign the number, move stock) and cancel (reverse).
  'post',
  'cancel',
  // Documents: download / print the document's PDF (Phase 3 "Document printing").
  'print',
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

/** Business documents: draft (create/edit), post, cancel, export. */
const DOCUMENT_ACTIONS = [
  'view',
  'create',
  'edit',
  'post',
  'cancel',
  'export',
] as const satisfies readonly PermissionAction[];

/** Reports: look and export. */
const REPORT_ACTIONS = ['view', 'export'] as const satisfies readonly PermissionAction[];

export interface ScreenDefinition {
  /** Menu group the screen belongs to. */
  readonly group:
    | 'masters'
    | 'crm'
    | 'sales'
    | 'purchase'
    | 'inventory'
    | 'accounts'
    | 'production'
    | 'projects'
    | 'settings';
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
  'crm.contact': {
    group: 'masters',
    label: 'Contact persons',
    actions: ['view', 'create', 'edit', 'deactivate', 'export'],
  },
  'masters.item': { group: 'masters', label: 'Items', actions: MASTER_ACTIONS },
  'masters.uom': { group: 'masters', label: 'Units (UOM)', actions: MASTER_ACTIONS },
  'masters.warehouse': { group: 'masters', label: 'Warehouses', actions: MASTER_ACTIONS },
  'masters.paymentTerm': { group: 'masters', label: 'Payment terms', actions: MASTER_ACTIONS },
  'masters.shift': {
    group: 'masters',
    label: 'Shifts',
    actions: ['view', 'create', 'edit', 'deactivate', 'export'],
  },
  'crm.lead': { group: 'crm', label: 'Leads', actions: ['view', 'create', 'edit', 'export'] },
  'crm.followUp': {
    group: 'crm',
    label: 'Activities',
    actions: ['view', 'create', 'edit', 'export'],
  },
  'sales.quotation': { group: 'sales', label: 'Quotations', actions: DOCUMENT_ACTIONS },
  'sales.order': { group: 'sales', label: 'Sales orders', actions: DOCUMENT_ACTIONS },
  'sales.deliveryChallan': {
    group: 'sales',
    label: 'Delivery challans',
    actions: [...DOCUMENT_ACTIONS, 'print'],
  },
  'sales.invoice': {
    group: 'sales',
    label: 'Sales invoices',
    actions: [...DOCUMENT_ACTIONS, 'print'],
  },
  'sales.return': { group: 'sales', label: 'Sales returns', actions: DOCUMENT_ACTIONS },
  'purchase.order': {
    group: 'purchase',
    label: 'Purchase orders',
    actions: [...DOCUMENT_ACTIONS, 'print'],
  },
  'purchase.receipt': {
    group: 'purchase',
    label: 'Goods receipts (GRN)',
    actions: DOCUMENT_ACTIONS,
  },
  'purchase.bill': { group: 'purchase', label: 'Purchase bills', actions: DOCUMENT_ACTIONS },
  'purchase.return': { group: 'purchase', label: 'Purchase returns', actions: DOCUMENT_ACTIONS },
  'inventory.openingStock': {
    group: 'inventory',
    label: 'Opening stock',
    // + import: the Excel upload of opening stock (README Phase 3).
    actions: [...DOCUMENT_ACTIONS, 'import'],
  },
  'inventory.adjustment': {
    group: 'inventory',
    label: 'Stock adjustments',
    actions: DOCUMENT_ACTIONS,
  },
  'inventory.stockTransfer': {
    group: 'inventory',
    label: 'Stock transfers',
    actions: DOCUMENT_ACTIONS,
  },
  // Bins inside warehouses (a master of the Inventory module); no bulk import yet.
  'inventory.bin': {
    group: 'inventory',
    label: 'Bins',
    actions: ['view', 'create', 'edit', 'deactivate', 'export'],
  },
  'inventory.stockLedger': { group: 'inventory', label: 'Stock ledger', actions: REPORT_ACTIONS },
  'inventory.stockOnHand': { group: 'inventory', label: 'Stock on hand', actions: REPORT_ACTIONS },
  'inventory.lowStock': { group: 'inventory', label: 'Low stock', actions: REPORT_ACTIONS },
  'accounts.receipt': { group: 'accounts', label: 'Receipts', actions: DOCUMENT_ACTIONS },
  'accounts.payment': { group: 'accounts', label: 'Payments', actions: DOCUMENT_ACTIONS },
  'accounts.ledger': { group: 'accounts', label: 'Party ledger', actions: REPORT_ACTIONS },
  'accounts.outstanding': { group: 'accounts', label: 'Outstanding', actions: REPORT_ACTIONS },
  'accounts.gstTds': { group: 'accounts', label: 'GST & TDS summary', actions: REPORT_ACTIONS },
  'production.dailyProduction': {
    group: 'production',
    label: 'Daily production',
    actions: DOCUMENT_ACTIONS,
  },
  // A master with its own menu group; no bulk import (owner-approved field list 2026-12-11).
  'projects.project': {
    group: 'projects',
    label: 'Projects',
    actions: ['view', 'create', 'edit', 'deactivate', 'export'],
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
    // View and create on masters; Projects view only (owner decision 2026-12-11).
    permissions: ALL_PERMISSIONS.filter(
      (key) =>
        (key.startsWith('masters.') && (key.endsWith('.view') || key.endsWith('.create'))) ||
        key === 'projects.project.view',
    ),
  },
} as const;
