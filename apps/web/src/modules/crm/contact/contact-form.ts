/**
 * Contact form values ⇄ the saved record and the request body. Pure, unit-tested. The values are
 * what the user typed; the backend trims and validates (no client validation).
 */
import type { Contact } from '@erp/shared';
import type { ServerFormErrorOptions } from '@/core/forms/server-errors';
import type { ContactRequest } from './contact.api';

export interface ContactFormValues {
  /** Customer id; `''` until one is chosen. */
  customerId: string;
  name: string;
  designation: string;
  mobile: string;
  email: string;
  isPrimary: boolean;
}

/** A new contact, with the customer chosen when the page was opened for one. */
export function emptyContactValues(customerId: string | null): ContactFormValues {
  return {
    customerId: customerId ?? '',
    name: '',
    designation: '',
    mobile: '',
    email: '',
    isPrimary: false,
  };
}

export function toContactFormValues(contact: Contact): ContactFormValues {
  return {
    customerId: contact.customer.id,
    name: contact.name,
    designation: contact.designation ?? '',
    mobile: contact.mobile ?? '',
    email: contact.email ?? '',
    isPrimary: contact.isPrimary,
  };
}

/** The create / edit body (PATCH sends the full input). */
export function toContactRequest(values: ContactFormValues): ContactRequest {
  return { ...values };
}

export const CONTACT_FORM_ERRORS: ServerFormErrorOptions = {
  fields: ['customerId', 'name', 'designation', 'mobile', 'email', 'isPrimary'],
};
