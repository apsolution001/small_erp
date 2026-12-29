/** Where each open "Getting started" step is done, and what the user needs to go there. */
import { IMPORT_TARGET_DEFINITIONS, type PermissionKey, type SetupStep } from '@erp/shared';

export interface SetupLink {
  readonly to: string;
  readonly label: string;
  /** Without it the link is not shown. */
  readonly permission?: PermissionKey;
}

const CREATE_LINKS: Record<SetupStep, SetupLink> = {
  warehouse: {
    to: '/masters/warehouses/new',
    label: 'Add warehouse',
    permission: 'masters.warehouse.create',
  },
  item: { to: '/masters/items/new', label: 'Add product', permission: 'masters.item.create' },
  openingStock: {
    to: '/inventory/opening-stock/new',
    label: 'Enter stock',
    permission: 'inventory.openingStock.create',
  },
  purchase: {
    to: '/purchase/orders/new',
    label: 'New purchase order',
    permission: 'purchase.order.create',
  },
  sale: { to: '/sales/orders/new', label: 'New sales order', permission: 'sales.order.create' },
  invoice: { to: '/sales/invoices/new', label: 'New invoice', permission: 'sales.invoice.create' },
  team: { to: '/settings/users/new', label: 'Add user', permission: 'settings.users.create' },
};

/** The list pages that have "Import from Excel". */
const IMPORT_LINKS: Partial<Record<SetupStep, SetupLink>> = {
  item: {
    to: '/masters/items',
    label: 'Import from Excel',
    permission: IMPORT_TARGET_DEFINITIONS.item.permission,
  },
  openingStock: {
    to: '/inventory/opening-stock',
    label: 'Import from Excel',
    permission: IMPORT_TARGET_DEFINITIONS.openingStock.permission,
  },
};

/** The links of an open step the user may use. With every seat used, inviting needs a plan. */
export function setupLinks(
  step: SetupStep,
  seatsFull: boolean,
  allowed: (permission: PermissionKey) => boolean,
): SetupLink[] {
  if (step === 'team' && seatsFull) {
    return allowed('masters.company.edit')
      ? [{ to: '/settings/subscription/choose-plan', label: 'Choose a plan' }]
      : [];
  }
  const links = [CREATE_LINKS[step], IMPORT_LINKS[step]];
  return links.filter(
    (link): link is SetupLink =>
      link !== undefined && (link.permission === undefined || allowed(link.permission)),
  );
}
