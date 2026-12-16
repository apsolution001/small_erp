/**
 * Lead form values ⇄ the saved record and the request body, and the customer form prefilled for
 * "Convert to customer". Pure, unit-tested. Values are what the user typed; the backend trims and
 * validates (no client validation).
 */
import type { Lead } from '@erp/shared';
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
  };
}

export function toLeadFormValues(lead: Lead): LeadFormValues {
  return {
    personName: lead.personName,
    companyName: lead.companyName ?? '',
    mobile: lead.mobile ?? '',
    email: lead.email ?? '',
    source: lead.source,
    status: lead.status,
    assignedToId: lead.assignedTo?.id ?? '',
    notes: lead.notes ?? '',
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
  };
}

export const LEAD_FORM_ERRORS: ServerFormErrorOptions = {
  fields: [
    'personName',
    'companyName',
    'mobile',
    'email',
    'source',
    'status',
    'assignedToId',
    'notes',
  ],
};

/**
 * The customer form of "Convert to customer", prefilled from the lead: name = company name (or the
 * person's name when there is no company), mobile and email; the code is the suggested next
 * customer code. Everything else (billing state …) is filled in by the user.
 */
export function toConvertCustomerValues(lead: Lead, suggestedCode: string): CustomerFormValues {
  return {
    ...emptyCustomerValues(suggestedCode),
    name: lead.companyName ?? lead.personName,
    mobile: lead.mobile ?? '',
    email: lead.email ?? '',
  };
}
