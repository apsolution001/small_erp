/**
 * Create organization form values ↔ API input (owner 2026-12-16). Pure.
 *
 * The same organization and first-user fields as the public sign-up, without a password (the API
 * generates a temporary one and returns it once), plus the free period: "free until" (after today)
 * and the number of users. No payment, no receipt. Every rule is checked by the API; its field
 * errors land under these fields.
 */
import type { OrganizationCreateInput } from '@erp/shared';

export interface CreateOrganizationValues {
  companyName: string;
  /** The first user: the organization's Admin. */
  name: string;
  email: string;
  mobile: string;
  freeUntil: string;
  seats: string;
}

export const CREATE_ORGANIZATION_FIELDS = [
  'companyName',
  'name',
  'email',
  'mobile',
  'freeUntil',
  'seats',
] as const;

export function emptyCreateOrganizationValues(): CreateOrganizationValues {
  return { companyName: '', name: '', email: '', mobile: '', freeUntil: '', seats: '' };
}

/** The API input: sent as typed; the API trims, lower-cases the email and validates. */
export function toCreateOrganizationInput(
  values: CreateOrganizationValues,
): OrganizationCreateInput {
  return {
    companyName: values.companyName,
    name: values.name,
    email: values.email,
    mobile: values.mobile,
    freeUntil: values.freeUntil,
    seats: values.seats,
  };
}
