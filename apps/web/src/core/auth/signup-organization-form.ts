/** The last sign-up step's values, and where the server's field errors go. */
import { type SignupOrganizationInput } from '@erp/shared';
import type { ServerFormErrorOptions } from '../forms/server-errors';

/** The API names the two warehouses `warehouses.0` / `.1`, TanStack Form `warehouses[0]` / `[1]`. */
export const ORGANIZATION_ERRORS: ServerFormErrorOptions = {
  fields: ['companyName', 'businessType', 'stateCode', 'gstin', 'warehouses[0]', 'warehouses[1]'],
};

export interface OrganizationValues {
  companyName: string;
  /** '' until chosen. */
  businessType: string;
  stateCode: string;
  gstin: string;
  warehouses: string[];
}

export const EMPTY_ORGANIZATION: OrganizationValues = {
  companyName: '',
  businessType: '',
  stateCode: '',
  gstin: '',
  warehouses: ['Main Warehouse'],
};

export function toOrganizationRequest(values: OrganizationValues): SignupOrganizationInput {
  // The server decides what is valid: an unchosen business type is answered with its message.
  return values as SignupOrganizationInput;
}
