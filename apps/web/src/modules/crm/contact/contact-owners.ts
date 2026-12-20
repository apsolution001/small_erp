/**
 * Who a contact person belongs to (contract `crm/contact-persons.ts`): per owner type, the
 * dropdown it is chosen from, the owner's page and the permission to open it. Types and labels come
 * from the backend's fixed list (`CONTACT_OWNER_TYPES`), never typed here.
 */
import {
  CONTACT_OWNER_TYPES,
  contactOwnerTypeSchema,
  type ContactOwner,
  type ContactOwnerType,
  type PermissionKey,
} from '@erp/shared';
import { recordOptions } from '@/core/forms/select-options';
import { optionLabel, type OptionsSource } from '@/core/options/options';
import { customerApi, customerPaths } from '@/modules/masters/customer/customer.api';
import { supplierApi, supplierPaths } from '@/modules/masters/supplier/supplier.api';
import { leadApi, leadPaths } from '../lead/lead.api';

interface OwnerKind {
  /** Server-searched dropdown of this owner type. */
  readonly source: OptionsSource;
  readonly placeholder: string;
  /** The owner's View page. */
  readonly view: (id: string) => string;
  /** Needed to open that page (else the owner is shown as text). */
  readonly viewPermission: PermissionKey;
}

export const CONTACT_OWNER_KINDS: Readonly<Record<ContactOwnerType, OwnerKind>> = {
  CUSTOMER: {
    source: customerApi.options,
    placeholder: 'Choose a customer',
    view: customerPaths.view,
    viewPermission: 'masters.customer.view',
  },
  SUPPLIER: {
    source: supplierApi.options,
    placeholder: 'Choose a supplier',
    view: supplierPaths.view,
    viewPermission: 'masters.supplier.view',
  },
  LEAD: {
    source: leadApi.options,
    placeholder: 'Choose a lead',
    view: leadPaths.view,
    viewPermission: 'crm.lead.view',
  },
};

/** "Belongs to" options: Customer, Supplier, Lead. */
export const OWNER_TYPE_OPTIONS = recordOptions(CONTACT_OWNER_TYPES);

/** `'CUSTOMER'` → true; anything else (a hand-edited URL, `''`) → false. */
export function isContactOwnerType(value: string): value is ContactOwnerType {
  return contactOwnerTypeSchema.safeParse(value).success;
}

export function ownerTypeLabel(type: ContactOwnerType): string {
  return CONTACT_OWNER_TYPES[type];
}

/** `CUS-0001 — Shree Traders`, or just the name for a lead (no code). */
export function ownerLabel(owner: ContactOwner): string {
  return optionLabel(owner);
}
