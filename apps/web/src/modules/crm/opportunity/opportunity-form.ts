/**
 * Opportunity form values ⇄ the saved record and the request body. Pure, unit-tested. The values
 * are what the user typed; the backend validates (no client validation).
 */
import type { Opportunity, OpportunityStage } from '@erp/shared';
import type { ServerFormErrorOptions } from '@/core/forms/server-errors';
import type { OpportunityRequest } from './opportunity.api';
import type { PartyKind } from './opportunity-display';

export interface OpportunityFormValues {
  title: string;
  /** "For a lead" / "For a customer": which of the two ids is sent. */
  partyType: PartyKind;
  /** Lead id; `''` until one is chosen. Kept while "customer" is on, sent as null. */
  leadId: string;
  /** Customer id; `''` until one is chosen. Kept while "lead" is on, sent as null. */
  customerId: string;
  stage: OpportunityStage;
  /** Amount as typed (`"125000.50"`). */
  expectedValue: string;
  /** `YYYY-MM-DD` from the date input; `''` when none. */
  expectedCloseDate: string;
  /** User id; `''` until one is chosen. */
  ownerId: string;
  notes: string;
}

/**
 * A new opportunity: stage New, expected value 0 (the contract's default, shown so it is never a
 * silent 0), owned by the logged-in user.
 */
export function emptyOpportunityValues(currentUserId: string): OpportunityFormValues {
  return {
    title: '',
    partyType: 'lead',
    leadId: '',
    customerId: '',
    stage: 'NEW',
    expectedValue: '0',
    expectedCloseDate: '',
    ownerId: currentUserId,
    notes: '',
  };
}

export function toOpportunityFormValues(opportunity: Opportunity): OpportunityFormValues {
  return {
    title: opportunity.title,
    partyType: opportunity.customer !== null ? 'customer' : 'lead',
    leadId: opportunity.lead?.id ?? '',
    customerId: opportunity.customer?.id ?? '',
    stage: opportunity.stage,
    expectedValue: opportunity.expectedValue,
    expectedCloseDate: opportunity.expectedCloseDate ?? '',
    ownerId: opportunity.owner.id,
    notes: opportunity.notes ?? '',
  };
}

/**
 * The create / edit body (PATCH sends the full input). Only the chosen party is sent; the other
 * is `null`. A party not chosen is `null` too, so the backend answers with its own message
 * ("Choose a lead or a customer").
 */
export function toOpportunityRequest(values: OpportunityFormValues): OpportunityRequest {
  const chosen = values.partyType === 'lead' ? values.leadId : values.customerId;
  const partyId = chosen === '' ? null : chosen;
  return {
    title: values.title,
    leadId: values.partyType === 'lead' ? partyId : null,
    customerId: values.partyType === 'customer' ? partyId : null,
    stage: values.stage,
    expectedValue: values.expectedValue,
    expectedCloseDate: values.expectedCloseDate,
    ownerId: values.ownerId,
    notes: values.notes,
  };
}

export const OPPORTUNITY_FORM_ERRORS: ServerFormErrorOptions = {
  fields: [
    'title',
    'leadId',
    'customerId',
    'stage',
    'expectedValue',
    'expectedCloseDate',
    'ownerId',
    'notes',
  ],
};

/**
 * The backend reports a missing party under `leadId`. When the customer field is the one on
 * screen, the message moves there (and the other way round), so it is never hidden.
 */
export function placePartyError(
  fields: Readonly<Record<string, string>>,
  partyType: PartyKind,
): Record<string, string> {
  const shown = partyType === 'lead' ? 'leadId' : 'customerId';
  const hidden = partyType === 'lead' ? 'customerId' : 'leadId';
  const { [hidden]: message, ...rest } = fields;
  if (message === undefined) return { ...fields };
  return { ...rest, [shown]: rest[shown] ?? message };
}
