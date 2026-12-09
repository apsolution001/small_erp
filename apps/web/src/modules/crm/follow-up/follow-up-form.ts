/**
 * Follow-up form values ⇄ the saved record and the request body; "Mark done"; the server errors
 * mapped onto the form's fields. Pure, unit-tested. Values are what the user typed; the backend
 * validates (no client validation).
 */
import type { FollowUp } from '@erp/shared';
import { serverFormErrors, type ServerFormErrors } from '@/core/forms/server-errors';
import type { FollowUpRequest } from './follow-up.api';
import { fromIndiaDateTime, toIndiaDateTime } from './follow-up-time';

/** Who the follow-up is with: the "For a lead / For a customer" switch. */
export type FollowUpParty = 'lead' | 'customer';

export interface FollowUpFormValues {
  /** `''` until one is chosen. */
  type: string;
  party: FollowUpParty;
  /** Both ids are kept while switching (so switching back keeps the choice); only one is sent. */
  leadId: string;
  customerId: string;
  /** India date `YYYY-MM-DD` and time `HH:mm` (sent together as `dueAt`). */
  dueDate: string;
  dueTime: string;
  assignedToId: string;
  notes: string;
  status: string;
  outcome: string;
}

/**
 * A new follow-up: Planned, assigned to the signed-in user, for the lead or customer of the URL
 * (`?leadId=` wins when both are given), else "for a lead" with nothing chosen.
 */
export function emptyFollowUpValues(options: {
  currentUserId: string;
  leadId?: string | null;
  customerId?: string | null;
}): FollowUpFormValues {
  const leadId = options.leadId ?? '';
  const customerId = leadId === '' ? (options.customerId ?? '') : '';
  return {
    type: '',
    party: leadId === '' && customerId !== '' ? 'customer' : 'lead',
    leadId,
    customerId,
    dueDate: '',
    dueTime: '',
    assignedToId: options.currentUserId,
    notes: '',
    status: 'PLANNED',
    outcome: '',
  };
}

export function toFollowUpFormValues(followUp: FollowUp): FollowUpFormValues {
  const due = fromIndiaDateTime(followUp.dueAt);
  return {
    type: followUp.type,
    party: followUp.lead === null && followUp.customer !== null ? 'customer' : 'lead',
    leadId: followUp.lead?.id ?? '',
    customerId: followUp.customer?.id ?? '',
    dueDate: due.date,
    dueTime: due.time,
    assignedToId: followUp.assignedTo.id,
    notes: followUp.notes ?? '',
    status: followUp.status,
    outcome: followUp.outcome ?? '',
  };
}

/** The create / edit body (PATCH sends the full input): only the chosen party, the other `null`. */
export function toFollowUpRequest(values: FollowUpFormValues): FollowUpRequest {
  const forLead = values.party === 'lead';
  return {
    type: values.type,
    leadId: forLead ? emptyToNull(values.leadId) : null,
    customerId: forLead ? null : emptyToNull(values.customerId),
    dueAt: toIndiaDateTime(values.dueDate, values.dueTime),
    assignedToId: values.assignedToId,
    notes: values.notes,
    status: values.status,
    outcome: values.outcome,
  };
}

/** "Mark done": the saved follow-up unchanged, with status Done. */
export function toMarkDoneRequest(followUp: FollowUp): FollowUpRequest {
  return {
    type: followUp.type,
    leadId: followUp.lead?.id ?? null,
    customerId: followUp.customer?.id ?? null,
    dueAt: followUp.dueAt,
    assignedToId: followUp.assignedTo.id,
    notes: followUp.notes ?? '',
    status: 'DONE',
    outcome: followUp.outcome ?? '',
  };
}

function emptyToNull(value: string): string | null {
  return value === '' ? null : value;
}

/** API field paths of `followUpInputSchema`. */
const API_FIELDS = [
  'type',
  'leadId',
  'customerId',
  'dueAt',
  'assignedToId',
  'notes',
  'status',
  'outcome',
] as const;

/**
 * A failed save as the form shows it. The API names differ from the form for two fields: `dueAt`
 * goes under the date box, and the party error ("Choose a lead or a customer", reported on
 * `leadId`) goes under the combobox on screen (lead or customer).
 */
export function followUpServerErrors(error: unknown, party: FollowUpParty): ServerFormErrors {
  const result = serverFormErrors(error, { fields: API_FIELDS });
  const partyField = party === 'lead' ? 'leadId' : 'customerId';
  const fields: Record<string, string> = {};
  for (const [path, message] of Object.entries(result.fields)) {
    const name =
      path === 'dueAt' ? 'dueDate' : path === 'leadId' || path === 'customerId' ? partyField : path;
    fields[name] ??= message;
  }
  return { fields, form: result.form };
}
