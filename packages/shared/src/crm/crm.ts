/**
 * CRM contracts: Leads, Contacts, Follow-ups, Opportunities (pipeline). Owner-approved field list
 * (2026-12-09), basic and easy. Fixed lists are owned by the backend: users pick, never add.
 */
import { z } from 'zod';
import { pageQuerySchema, listQuerySchema, listResponseSchema } from '../core/list.js';
import {
  moneySchema,
  optionalEmailSchema,
  optionalMobileSchema,
  optionalText,
} from '../masters/common.js';
import { customerInputSchema, customerSchema } from '../masters/parties.js';

const userRefSchema = z.object({ id: z.uuid(), name: z.string() });
const customerRefSchema = z.object({ id: z.uuid(), code: z.string(), name: z.string() });
const leadRefSchema = z.object({ id: z.uuid(), personName: z.string() });
const timestamps = {
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
};
const requiredName = (message: string, max = 150) =>
  z.string().trim().min(1, message).max(max, 'Too long.');
/** A date picked in a form: `YYYY-MM-DD`; empty → null. */
const optionalDateSchema = z
  .string()
  .trim()
  .transform((value) => (value === '' ? null : value))
  .pipe(z.iso.date('Enter a valid date.').nullable())
  .prefault('');

// ---------- leads ----------

export const LEAD_SOURCES = {
  WALK_IN: 'Walk-in',
  PHONE: 'Phone',
  WEBSITE: 'Website',
  REFERRAL: 'Referral',
  SOCIAL_MEDIA: 'Social media',
  OTHER: 'Other',
} as const;
export const leadSourceSchema = z.enum(
  ['WALK_IN', 'PHONE', 'WEBSITE', 'REFERRAL', 'SOCIAL_MEDIA', 'OTHER'],
  { error: 'Choose a source.' },
);
export type LeadSource = z.infer<typeof leadSourceSchema>;

export const LEAD_STATUSES = {
  NEW: 'New',
  CONTACTED: 'Contacted',
  QUALIFIED: 'Qualified',
  LOST: 'Lost',
  CONVERTED: 'Converted',
} as const;
export const leadStatusSchema = z.enum(['NEW', 'CONTACTED', 'QUALIFIED', 'LOST', 'CONVERTED']);
export type LeadStatus = z.infer<typeof leadStatusSchema>;
/** Statuses a user may set by hand; CONVERTED is set only by "Convert to customer". */
export const editableLeadStatusSchema = z.enum(['NEW', 'CONTACTED', 'QUALIFIED', 'LOST'], {
  error: 'Choose a status.',
});

export const leadInputSchema = z.object({
  personName: requiredName('Enter the person’s name.', 100),
  companyName: optionalText(150),
  mobile: optionalMobileSchema,
  email: optionalEmailSchema,
  source: leadSourceSchema,
  status: editableLeadStatusSchema.prefault('NEW'),
  assignedToId: z.uuid().nullable().prefault(null),
  notes: optionalText(2000),
});
export type LeadInput = z.input<typeof leadInputSchema>;

export const leadSchema = z.object({
  id: z.uuid(),
  personName: z.string(),
  companyName: z.string().nullable(),
  mobile: z.string().nullable(),
  email: z.string().nullable(),
  source: leadSourceSchema,
  status: leadStatusSchema,
  assignedTo: userRefSchema.nullable(),
  notes: z.string().nullable(),
  convertedCustomer: customerRefSchema.nullable(),
  ...timestamps,
});
export type Lead = z.infer<typeof leadSchema>;

export const leadListQuerySchema = pageQuerySchema([
  'personName',
  'companyName',
  'status',
  'createdAt',
]).extend({
  status: leadStatusSchema.optional(),
  source: leadSourceSchema.optional(),
  assignedToId: z.uuid().optional(),
});
export const leadListResponseSchema = listResponseSchema(leadSchema);

/**
 * `POST /api/crm/leads/:id/convert`: creates the customer from the form (prefilled from the lead
 * on screen) and marks the lead CONVERTED, in one transaction. A lead converts only once.
 */
export const convertLeadInputSchema = customerInputSchema;
export const convertLeadResponseSchema = z.object({
  lead: leadSchema,
  customer: customerSchema,
});

// ---------- contacts ----------

export const contactInputSchema = z.object({
  customerId: z.uuid('Choose a customer.'),
  name: requiredName('Enter the name.', 100),
  designation: optionalText(100),
  mobile: optionalMobileSchema,
  email: optionalEmailSchema,
  /** One primary contact per customer: saving a new primary clears the old one. */
  isPrimary: z.boolean().prefault(false),
});
export type ContactInput = z.input<typeof contactInputSchema>;

export const contactSchema = z.object({
  id: z.uuid(),
  customer: customerRefSchema,
  name: z.string(),
  designation: z.string().nullable(),
  mobile: z.string().nullable(),
  email: z.string().nullable(),
  isPrimary: z.boolean(),
  isActive: z.boolean(),
  ...timestamps,
});
export type Contact = z.infer<typeof contactSchema>;

export const contactListQuerySchema = listQuerySchema(['name', 'customer']).extend({
  customerId: z.uuid().optional(),
});
export const contactListResponseSchema = listResponseSchema(contactSchema);

// ---------- follow-ups ----------

export const FOLLOW_UP_TYPES = {
  CALL: 'Call',
  MEETING: 'Meeting',
  EMAIL: 'Email',
  WHATSAPP: 'WhatsApp',
  VISIT: 'Visit',
} as const;
export const followUpTypeSchema = z.enum(['CALL', 'MEETING', 'EMAIL', 'WHATSAPP', 'VISIT'], {
  error: 'Choose a type.',
});
export const FOLLOW_UP_STATUSES = {
  PLANNED: 'Planned',
  DONE: 'Done',
  CANCELLED: 'Cancelled',
} as const;
export const followUpStatusSchema = z.enum(['PLANNED', 'DONE', 'CANCELLED'], {
  error: 'Choose a status.',
});

/** Exactly one of a lead or a customer. */
const leadOrCustomer = {
  leadId: z.uuid().nullable().prefault(null),
  customerId: z.uuid().nullable().prefault(null),
};
function exactlyOneParty(value: { leadId: string | null; customerId: string | null }) {
  return (value.leadId === null) !== (value.customerId === null);
}
const PARTY_MESSAGE = 'Choose a lead or a customer (one of them).';

export const followUpInputSchema = z
  .object({
    type: followUpTypeSchema,
    ...leadOrCustomer,
    /** Date and time with offset, e.g. `2026-12-10T10:30:00+05:30`. */
    dueAt: z.iso.datetime({ offset: true, error: 'Enter the due date and time.' }),
    assignedToId: z.uuid('Choose who does it.'),
    notes: optionalText(2000),
    status: followUpStatusSchema.prefault('PLANNED'),
    outcome: optionalText(2000),
  })
  .refine(exactlyOneParty, { path: ['leadId'], error: PARTY_MESSAGE });
export type FollowUpInput = z.input<typeof followUpInputSchema>;

export const followUpSchema = z.object({
  id: z.uuid(),
  type: followUpTypeSchema,
  lead: leadRefSchema.nullable(),
  customer: customerRefSchema.nullable(),
  dueAt: z.iso.datetime({ offset: true }),
  assignedTo: userRefSchema,
  notes: z.string().nullable(),
  status: followUpStatusSchema,
  outcome: z.string().nullable(),
  completedAt: z.iso.datetime({ offset: true }).nullable(),
  ...timestamps,
});
export type FollowUp = z.infer<typeof followUpSchema>;

export const followUpListQuerySchema = pageQuerySchema(['dueAt', 'type', 'status']).extend({
  status: followUpStatusSchema.optional(),
  type: followUpTypeSchema.optional(),
  assignedToId: z.uuid().optional(),
  leadId: z.uuid().optional(),
  customerId: z.uuid().optional(),
  /** Due on or after / before these dates (`YYYY-MM-DD`, company local day). */
  dueFrom: z.iso.date().optional(),
  dueTo: z.iso.date().optional(),
});
export const followUpListResponseSchema = listResponseSchema(followUpSchema);

// ---------- opportunities (pipeline) ----------

export const OPPORTUNITY_STAGES = {
  NEW: 'New',
  PROPOSAL: 'Proposal',
  NEGOTIATION: 'Negotiation',
  WON: 'Won',
  LOST: 'Lost',
} as const;
export const opportunityStageSchema = z.enum(['NEW', 'PROPOSAL', 'NEGOTIATION', 'WON', 'LOST'], {
  error: 'Choose a stage.',
});
export type OpportunityStage = z.infer<typeof opportunityStageSchema>;

export const opportunityInputSchema = z
  .object({
    title: requiredName('Enter a title.'),
    ...leadOrCustomer,
    stage: opportunityStageSchema.prefault('NEW'),
    expectedValue: moneySchema.prefault('0'),
    expectedCloseDate: optionalDateSchema,
    ownerId: z.uuid('Choose the owner.'),
    notes: optionalText(2000),
  })
  .refine(exactlyOneParty, { path: ['leadId'], error: PARTY_MESSAGE });
export type OpportunityInput = z.input<typeof opportunityInputSchema>;

export const opportunitySchema = z.object({
  id: z.uuid(),
  title: z.string(),
  lead: leadRefSchema.nullable(),
  customer: customerRefSchema.nullable(),
  stage: opportunityStageSchema,
  expectedValue: z.string(),
  expectedCloseDate: z.iso.date().nullable(),
  owner: userRefSchema,
  notes: z.string().nullable(),
  closedAt: z.iso.datetime({ offset: true }).nullable(),
  ...timestamps,
});
export type Opportunity = z.infer<typeof opportunitySchema>;

export const opportunityListQuerySchema = pageQuerySchema([
  'title',
  'stage',
  'expectedValue',
  'expectedCloseDate',
]).extend({
  stage: opportunityStageSchema.optional(),
  ownerId: z.uuid().optional(),
});
export const opportunityListResponseSchema = listResponseSchema(opportunitySchema);

/** `PATCH /api/crm/opportunities/:id/stage`: move a card on the pipeline board. */
export const opportunityStageInputSchema = z.object({ stage: opportunityStageSchema });
