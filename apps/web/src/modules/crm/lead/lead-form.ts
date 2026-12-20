/**
 * Lead form values ⇄ the saved record and the request body, and the customer form prefilled for
 * "Convert to customer". Pure, unit-tested. Values are what the user typed; the backend trims and
 * validates (no client validation).
 */
import type { LeadDetail } from '@erp/shared';
import {
  isContactPersonsErrorField,
  toContactPersonValues,
  toLeadContactPersonsRequest,
  type ContactPersonValues,
} from '@/components/contact-persons/contact-persons-form';
import type { ServerFormErrorOptions } from '@/core/forms/server-errors';
import {
  emptyCustomerValues,
  type CustomerFormValues,
} from '@/modules/masters/customer/customer-form';
import type { LeadRequest } from './lead.api';

export interface LeadFormValues {
  personName: string;
  companyName: string;
  mobile: string;
  email: string;
  /** `''` until one is chosen (the backend answers "Choose a source."). */
  source: string;
  status: string;
  /** User id; `''` when nobody is assigned. */
  assignedToId: string;
  notes: string;
  /** The lead's other people (its own person is the main one): no primary. */
  contactPersons: ContactPersonValues[];
}

/**
 * A new lead: status New (the contract's default), assigned to the signed-in user who creates it
 * (they can pick someone else or clear it); nothing else chosen.
 */
export function emptyLeadValues(currentUserId: string): LeadFormValues {
  return {
    personName: '',
    companyName: '',
    mobile: '',
    email: '',
    source: '',
    status: 'NEW',
    assignedToId: currentUserId,
    notes: '',
    contactPersons: [],
  };
}

export function toLeadFormValues(lead: LeadDetail): LeadFormValues {
  return {
    personName: lead.personName,
    companyName: lead.companyName ?? '',
    mobile: lead.mobile ?? '',
    email: lead.email ?? '',
    source: lead.source,
    status: lead.status,
    assignedToId: lead.assignedTo?.id ?? '',
    notes: lead.notes ?? '',
    contactPersons: lead.contactPersons.map(toContactPersonValues),
  };
}

/** The create / edit body (PATCH sends the full input); nobody assigned is `null`. */
export function toLeadRequest(values: LeadFormValues): LeadRequest {
  return {
    personName: values.personName,
    companyName: values.companyName,
    mobile: values.mobile,
    email: values.email,
    source: values.source,
    status: values.status,
    assignedToId: values.assignedToId === '' ? null : values.assignedToId,
    notes: values.notes,
    contactPersons: toLeadContactPersonsRequest(values.contactPersons),
  };
}

const LEAD_FIELDS: readonly string[] = [
  'personName',
  'companyName',
  'mobile',
  'email',
  'source',
  'status',
  'assignedToId',
  'notes',
];

/** Server error paths that belong to a field (`contactPersons[2].name` → that person's cell). */
export const LEAD_FORM_ERRORS: ServerFormErrorOptions = {
  fields: (name) =>
    LEAD_FIELDS.includes(name) || isContactPersonsErrorField(name, { withPrimary: false }),
};

/**
 * The customer's contact persons on "Convert to customer": the lead's own person as a NEW primary
 * person, then the lead's other people WITH their ids (so the server moves them to the customer
 * instead of copying them), none primary.
 */
function toConvertContactPersons(lead: LeadDetail): ContactPersonValues[] {
  const own: ContactPersonValues = {
    id: null,
    name: lead.personName,
    designation: '',
    mobile: lead.mobile ?? '',
    email: lead.email ?? '',
    isPrimary: true,
  };
  const others = lead.contactPersons.map((person) => ({
    ...toContactPersonValues(person),
    isPrimary: false,
  }));
  return [own, ...others];
}

/**
 * The customer form of "Convert to customer", prefilled from the lead: name = company name (or the
 * person's name when there is no company), mobile, email and the lead's people (see
 * `toConvertContactPersons`); the code is the suggested next customer code. Everything else
 * (billing state …) is filled in by the user.
 */
export function toConvertCustomerValues(
  lead: LeadDetail,
  suggestedCode: string,
): CustomerFormValues {
  return {
    ...emptyCustomerValues(suggestedCode),
    name: lead.companyName ?? lead.personName,
    mobile: lead.mobile ?? '',
    email: lead.email ?? '',
    contactPersons: toConvertContactPersons(lead),
  };
}
