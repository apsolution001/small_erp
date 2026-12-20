/**
 * Contact person form values ⇄ the saved record and the request body. Pure, unit-tested. The values
 * are what the user typed; the backend trims and validates (no client validation).
 */
import type { Contact } from '@erp/shared';
import type { ServerFormErrorOptions } from '@/core/forms/server-errors';
import type { ContactOwnerFilter, ContactRequest } from './contact.api';

export interface ContactFormValues {
  /** Customer / supplier / lead; `''` until one is chosen. */
  ownerType: string;
  /** The owner's id; `''` until one is chosen (cleared when the type changes). */
  ownerId: string;
  name: string;
  designation: string;
  mobile: string;
  email: string;
  /** Customer / supplier only: always `false` for a lead's person. */
  isPrimary: boolean;
}

/** A new contact person, with the owner chosen when the page was opened for one. */
export function emptyContactValues(owner: ContactOwnerFilter): ContactFormValues {
  return {
    ownerType: owner.ownerType ?? '',
    ownerId: owner.ownerId ?? '',
    name: '',
    designation: '',
    mobile: '',
    email: '',
    isPrimary: false,
  };
}

export function toContactFormValues(contact: Contact): ContactFormValues {
  return {
    ownerType: contact.owner.type,
    ownerId: contact.owner.id,
    name: contact.name,
    designation: contact.designation ?? '',
    mobile: contact.mobile ?? '',
    email: contact.email ?? '',
    isPrimary: contact.isPrimary,
  };
}

/** The create / edit body (PATCH sends the full input). A lead's person is never primary. */
export function toContactRequest(values: ContactFormValues): ContactRequest {
  return { ...values, isPrimary: values.ownerType === 'LEAD' ? false : values.isPrimary };
}

export const CONTACT_FORM_ERRORS: ServerFormErrorOptions = {
  fields: ['ownerType', 'ownerId', 'name', 'designation', 'mobile', 'email', 'isPrimary'],
};
