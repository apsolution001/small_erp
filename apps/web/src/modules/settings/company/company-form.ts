/**
 * The settings form's values and its server-error mapping. Pure, so it is unit-tested without a
 * browser; the page (`CompanySettingsFormPage.tsx`) only renders them.
 */
import {
  documentTypeSchema,
  type CompanySettings,
  type DocumentType,
  type StateCode,
} from '@erp/shared';
import type { ServerFormErrorOptions } from '@/core/forms/server-errors';

/** Form values: the text the user typed (the backend trims, upper-cases and validates). */
export interface CompanyFormValues {
  name: string;
  gstin: string;
  pan: string;
  tan: string;
  address: string;
  city: string;
  stateCode: StateCode | null;
  pincode: string;
  phone: string;
  email: string;
  documentPrefixes: Record<DocumentType, string>;
}

/** A prefix field's form name, the same as the API's error path (`documentPrefixes.salesOrder`). */
export const prefixField = (type: DocumentType) => `documentPrefixes.${type}` as const;

/** Every field a server message can be shown under; other paths go to the form's Alert. */
export const COMPANY_FORM_ERRORS: ServerFormErrorOptions = {
  fields: [
    'name',
    'gstin',
    'pan',
    'tan',
    'address',
    'city',
    'stateCode',
    'pincode',
    'phone',
    'email',
    ...documentTypeSchema.options.map(prefixField),
  ],
};

/** The saved settings as form values: empty values become '' (the state stays `null`). */
export function toCompanyFormValues(company: CompanySettings): CompanyFormValues {
  const prefixes = {} as Record<DocumentType, string>;
  for (const type of documentTypeSchema.options) prefixes[type] = company.documentPrefixes[type];
  return {
    name: company.name,
    gstin: company.gstin ?? '',
    pan: company.pan ?? '',
    tan: company.tan ?? '',
    address: company.address ?? '',
    city: company.city ?? '',
    // The record carries the code as a plain string; it is sent back as it is and the backend
    // judges it (a code the dropdown does not offer shows as "Choose a state").
    stateCode: company.stateCode as StateCode | null,
    pincode: company.pincode ?? '',
    phone: company.phone ?? '',
    email: company.email ?? '',
    documentPrefixes: prefixes,
  };
}
