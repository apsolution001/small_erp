/**
 * Lead form values ⇄ the saved record and the request body, the prefill from an existing customer,
 * and the customer form prefilled for "Convert to customer". Pure, unit-tested. Values are what
 * the user typed; the backend trims and validates (no client validation).
 */
import type { CustomerDetail, LeadDetail } from '@erp/shared';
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
  title: string;
  personName: string;
  companyName: string;
  mobile: string;
  email: string;
  /** `''` until one is chosen (the backend answers "Choose a source."). */
  source: string;
  /** Stage id; `''` = the first active open stage (the backend's default). */
  stageId: string;
  /** The existing customer this deal is for; `''` for a new person. Fixed once saved. */
  customerId: string;
  /** Amount as typed (`"125000.50"`). */
  expectedValue: string;
  /** `YYYY-MM-DD` from the date input; `''` when none. */
  expectedCloseDate: string;
  /** User id; `''` when nobody is assigned. */
  assignedToId: string;
  notes: string;
  /** The lead's other people (its own person is the main one): no primary. */
  contactPersons: ContactPersonValues[];
}

/**
 * A new lead: first open stage, expected value 0 (the contract's default, shown so it is never a
 * silent 0), assigned to the signed-in user who creates it (they can pick someone else or clear
 * it); nothing else chosen.
 */
export function emptyLeadValues(currentUserId: string): LeadFormValues {
  return {
    title: '',
    personName: '',
    companyName: '',
    mobile: '',
    email: '',
    source: '',
    stageId: '',
    customerId: '',
    expectedValue: '0',
    expectedCloseDate: '',
    assignedToId: currentUserId,
    notes: '',
    contactPersons: [],
  };
}

export function toLeadFormValues(lead: LeadDetail): LeadFormValues {
  return {
    title: lead.title ?? '',
    personName: lead.personName,
    companyName: lead.companyName ?? '',
    mobile: lead.mobile ?? '',
    email: lead.email ?? '',
    source: lead.source,
    stageId: lead.stage.id,
    customerId: lead.customer?.id ?? '',
    expectedValue: lead.expectedValue,
    expectedCloseDate: lead.expectedCloseDate ?? '',
    assignedToId: lead.assignedTo?.id ?? '',
    notes: lead.notes ?? '',
    contactPersons: lead.contactPersons.map(toContactPersonValues),
  };
}

const emptyToNull = (value: string): string | null => (value === '' ? null : value);

/** The create / edit body (PATCH sends the full input); an empty choice is `null`. */
export function toLeadRequest(values: LeadFormValues): LeadRequest {
  return {
    title: values.title,
    personName: values.personName,
    companyName: values.companyName,
    mobile: values.mobile,
    email: values.email,
    source: values.source,
    stageId: emptyToNull(values.stageId),
    customerId: emptyToNull(values.customerId),
    expectedValue: values.expectedValue,
    expectedCloseDate: values.expectedCloseDate,
    assignedToId: emptyToNull(values.assignedToId),
    notes: values.notes,
    contactPersons: toLeadContactPersonsRequest(values.contactPersons),
  };
}

const LEAD_FIELDS: readonly string[] = [
  'title',
  'personName',
  'companyName',
  'mobile',
  'email',
  'source',
  'stageId',
  'customerId',
  'expectedValue',
  'expectedCloseDate',
  'assignedToId',
  'notes',
];

/** Server error paths that belong to a field (`contactPersons[2].name` → that person's cell). */
export const LEAD_FORM_ERRORS: ServerFormErrorOptions = {
  fields: (name) =>
    LEAD_FIELDS.includes(name) || isContactPersonsErrorField(name, { withPrimary: false }),
};

type PrefillField = 'personName' | 'companyName' | 'mobile' | 'email';

/**
 * "For existing customer": what the chosen customer fills in, ONLY for fields still empty (never
 * overwrites typing). Company = the customer's name; person, mobile and email = its active
 * primary contact person, mobile and email falling back to the customer's own.
 */
export function customerPrefill(
  values: Pick<LeadFormValues, PrefillField>,
  customer: CustomerDetail,
): Partial<Record<PrefillField, string>> {
  const primary = customer.contactPersons.find((person) => person.isPrimary) ?? null;
  const offered: Record<PrefillField, string> = {
    personName: primary?.name ?? '',
    companyName: customer.name,
    mobile: primary?.mobile ?? customer.mobile ?? '',
    email: primary?.email ?? customer.email ?? '',
  };
  const changes: Partial<Record<PrefillField, string>> = {};
  for (const field of Object.keys(offered) as PrefillField[]) {
    if (values[field].trim() === '' && offered[field] !== '') changes[field] = offered[field];
  }
  return changes;
}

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
