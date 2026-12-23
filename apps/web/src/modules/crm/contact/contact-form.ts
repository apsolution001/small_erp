/**
 * Contact person form values ⇄ the saved record and the request body. Pure, unit-tested. The values
 * are what the user typed; the backend trims and validates (no client validation).
 */
import { contactOwnerTypeSchema, type Contact } from '@erp/shared';
import type { DuplicateExclude } from '@/components/duplicate-warning/contact-duplicates.api';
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

/**
 * What the duplicate mobile / email hints of this form leave out. The chosen owner, which also
 * leaves out all of its people (this one included, once saved): a person sharing the office
 * number of its own customer, or of a colleague there, is not a duplicate. When an edit moves the
 * person to another owner, the person is still saved under the old one, so only the person itself
 * is left out. Nothing on a new person without an owner yet.
 */
export function contactDuplicateExclude(
  contact: Contact | null,
  values: Pick<ContactFormValues, 'ownerType' | 'ownerId'>,
): DuplicateExclude | null {
  const ownerType = contactOwnerTypeSchema.safeParse(values.ownerType).data;
  const { ownerId } = values;
  const ownerUnchanged =
    contact === null || (contact.owner.type === ownerType && contact.owner.id === ownerId);
  if (ownerType !== undefined && ownerId !== '' && ownerUnchanged) {
    return { type: ownerType, id: ownerId };
  }
  return contact === null ? null : { type: 'CONTACT_PERSON', id: contact.id };
}

export const CONTACT_FORM_ERRORS: ServerFormErrorOptions = {
  fields: ['ownerType', 'ownerId', 'name', 'designation', 'mobile', 'email', 'isPrimary'],
};
