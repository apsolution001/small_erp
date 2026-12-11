/**
 * Customer form values ⇄ the saved record and the request body. Pure, unit-tested. The values are
 * what the user typed; the backend trims, upper-cases and validates (no client validation).
 */
import type { Address, Customer } from '@erp/shared';
import type { ServerFormErrorOptions } from '@/core/forms/server-errors';
import type { CustomerAddressRequest, CustomerRequest } from './customer.api';

export interface AddressFormValues {
  address: string;
  city: string;
  /** GST state code; `''` until one is chosen. */
  stateCode: string;
  pincode: string;
}

export interface CustomerFormValues {
  code: string;
  name: string;
  contactPerson: string;
  mobile: string;
  email: string;
  gstin: string;
  billing: AddressFormValues;
  shippingSameAsBilling: boolean;
  /** Kept while "Same as billing" is on (so switching back keeps what was typed), sent as null. */
  shipping: AddressFormValues;
  /** Payment term id; `''` when none. */
  paymentTermId: string;
  /** As typed; `''` → no opening balance. */
  openingBalance: string;
  openingBalanceDate: string;
}

const EMPTY_ADDRESS: AddressFormValues = { address: '', city: '', stateCode: '', pincode: '' };

export function emptyCustomerValues(code: string): CustomerFormValues {
  return {
    code,
    name: '',
    contactPerson: '',
    mobile: '',
    email: '',
    gstin: '',
    billing: { ...EMPTY_ADDRESS },
    shippingSameAsBilling: true,
    shipping: { ...EMPTY_ADDRESS },
    paymentTermId: '',
    openingBalance: '',
    openingBalanceDate: '',
  };
}

function toAddressValues(address: Address | null): AddressFormValues {
  if (address === null) return { ...EMPTY_ADDRESS };
  return {
    address: address.address ?? '',
    city: address.city ?? '',
    stateCode: address.stateCode,
    pincode: address.pincode ?? '',
  };
}

export function toCustomerFormValues(customer: Customer): CustomerFormValues {
  return {
    code: customer.code,
    name: customer.name,
    contactPerson: customer.contactPerson ?? '',
    mobile: customer.mobile ?? '',
    email: customer.email ?? '',
    gstin: customer.gstin ?? '',
    billing: toAddressValues(customer.billing),
    shippingSameAsBilling: customer.shippingSameAsBilling,
    shipping: toAddressValues(customer.shipping),
    paymentTermId: customer.paymentTerm?.id ?? '',
    openingBalance: customer.openingBalance,
    openingBalanceDate: customer.openingBalanceDate ?? '',
  };
}

function toAddressRequest(values: AddressFormValues): CustomerAddressRequest {
  return { ...values };
}

/**
 * The create / edit body (PATCH sends the full input). Shipping is sent only when it differs from
 * billing; no payment term is `null` (the API's "none").
 */
export function toCustomerRequest(values: CustomerFormValues): CustomerRequest {
  return {
    code: values.code,
    name: values.name,
    contactPerson: values.contactPerson,
    mobile: values.mobile,
    email: values.email,
    gstin: values.gstin,
    billing: toAddressRequest(values.billing),
    shippingSameAsBilling: values.shippingSameAsBilling,
    shipping: values.shippingSameAsBilling ? null : toAddressRequest(values.shipping),
    paymentTermId: values.paymentTermId === '' ? null : values.paymentTermId,
    openingBalance: values.openingBalance,
    openingBalanceDate: values.openingBalanceDate,
  };
}

const ADDRESS_FIELDS = ['address', 'city', 'stateCode', 'pincode'] as const;

/**
 * Server error paths that belong to a field (TanStack nested names, e.g. `billing.stateCode`,
 * `shipping.city`). Anything else (e.g. `shipping` as a whole) goes to the Alert above the form.
 */
export const CUSTOMER_FORM_ERRORS: ServerFormErrorOptions = {
  fields: [
    'code',
    'name',
    'contactPerson',
    'mobile',
    'email',
    'gstin',
    ...ADDRESS_FIELDS.map((field) => `billing.${field}`),
    'shippingSameAsBilling',
    ...ADDRESS_FIELDS.map((field) => `shipping.${field}`),
    'paymentTermId',
    'openingBalance',
    'openingBalanceDate',
  ],
};
