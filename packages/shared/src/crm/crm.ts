/**
 * CRM contracts: Leads (one record per deal, with the pipeline), Contacts, Activities. Field list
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
import { customerDetailSchema, customerInputSchema } from '../masters/parties.js';
import {
  contactOwnerTypeSchema,
  contactPersonSchema,
  leadContactPersonsInputSchema,
} from './contact-persons.js';
import { leadStageKindSchema, leadStageRefSchema } from './lead-stages.js';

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

/**
 * A lead is ONE deal, Odoo style (owner, 2026-12-23: leads and opportunities merged). It is for a
 * new person (not yet a customer: "Convert to customer" creates one) OR an existing customer
 * (repeat business). It moves through the company's own stages (`lead-stages.ts`); a lead stays
 * editable after conversion, its customer link never changes once set. A person with two deals
 * is two leads.
 */
export const leadInputSchema = z.object({
  /** What the deal is ("500 kg MS rods"); optional. */
  title: optionalText(150),
  personName: requiredName('Enter the person’s name.', 100),
  companyName: optionalText(150),
  mobile: optionalMobileSchema,
  email: optionalEmailSchema,
  source: leadSourceSchema,
  /** null → the first active OPEN stage. */
  stageId: z.uuid().nullable().prefault(null),
  /** An existing customer this deal is for; null for a new person. Fixed once set. */
  customerId: z.uuid().nullable().prefault(null),
  expectedValue: moneySchema.prefault('0'),
  expectedCloseDate: optionalDateSchema,
  assignedToId: z.uuid().nullable().prefault(null),
  notes: optionalText(2000),
  /** Other people of the lead (its own person is the main one); moved to the customer on convert. */
  contactPersons: leadContactPersonsInputSchema,
});
export type LeadInput = z.input<typeof leadInputSchema>;

export const leadSchema = z.object({
  id: z.uuid(),
  title: z.string().nullable(),
  personName: z.string(),
  companyName: z.string().nullable(),
  mobile: z.string().nullable(),
  email: z.string().nullable(),
  source: leadSourceSchema,
  stage: leadStageRefSchema,
  /** The customer this lead is for: chosen on the lead, or created by "Convert to customer". */
  customer: customerRefSchema.nullable(),
  expectedValue: z.string(),
  expectedCloseDate: z.iso.date().nullable(),
  assignedTo: userRefSchema.nullable(),
  notes: z.string().nullable(),
  /** When the lead last entered a WON or LOST stage; null while open. */
  closedAt: z.iso.datetime({ offset: true }).nullable(),
  ...timestamps,
});
export type Lead = z.infer<typeof leadSchema>;

/** One lead with its other (active) contact persons: GET /:id, create, update. */
export const leadDetailSchema = leadSchema.extend({
  contactPersons: z.array(contactPersonSchema),
});
export type LeadDetail = z.infer<typeof leadDetailSchema>;

export const leadListQuerySchema = pageQuerySchema([
  'personName',
  'companyName',
  'stage',
  'expectedValue',
  'expectedCloseDate',
  'createdAt',
]).extend({
  stageId: z.uuid().optional(),
  /** OPEN = still being worked on (the board's columns), WON / LOST = closed. */
  stageKind: leadStageKindSchema.optional(),
  source: leadSourceSchema.optional(),
  assignedToId: z.uuid().optional(),
  customerId: z.uuid().optional(),
});
export const leadListResponseSchema = listResponseSchema(leadSchema);

/** `PATCH /api/crm/leads/:id/stage`: move a card on the pipeline board (an active stage). */
export const leadStageMoveInputSchema = z.object({ stageId: z.uuid('Choose a stage.') });

/**
 * `POST /api/crm/leads/:id/convert`: creates the customer from the form (prefilled from the lead
 * on screen) and links it to the lead, in one transaction. Only a lead with no customer converts;
 * its stage does not change. `contactPersons` is prefilled on screen with the lead's own person
 * (primary, new line) plus the lead's other people (lines WITH their ids): those are MOVED to the
 * new customer, not copied.
 */
export const convertLeadInputSchema = customerInputSchema;
export const convertLeadResponseSchema = z.object({
  lead: leadSchema,
  customer: customerDetailSchema,
});

// ---------- contact persons (CRM → Contact Persons) ----------

/**
 * One contact person, created or edited on CRM → Contact Persons. It belongs to exactly one owner
 * (customer, supplier or lead, `contact-persons.ts`). Only a customer's or supplier's person can
 * be primary (one per owner: saving a new primary clears the old one).
 */
export const contactInputSchema = z.object({
  ownerType: contactOwnerTypeSchema,
  ownerId: z.uuid('Choose who this person belongs to.'),
  name: requiredName('Enter the name.', 100),
  designation: optionalText(100),
  mobile: optionalMobileSchema,
  email: optionalEmailSchema,
  isPrimary: z.boolean().prefault(false),
});
export type ContactInput = z.input<typeof contactInputSchema>;

/** The owner as a list row shows it: a customer's / supplier's code, a lead has none. */
export const contactOwnerSchema = z.object({
  type: contactOwnerTypeSchema,
  id: z.uuid(),
  code: z.string().nullable(),
  name: z.string(),
});
export type ContactOwner = z.infer<typeof contactOwnerSchema>;

export const contactSchema = z.object({
  id: z.uuid(),
  owner: contactOwnerSchema,
  name: z.string(),
  designation: z.string().nullable(),
  mobile: z.string().nullable(),
  email: z.string().nullable(),
  isPrimary: z.boolean(),
  isActive: z.boolean(),
  ...timestamps,
});
export type Contact = z.infer<typeof contactSchema>;

export const contactListQuerySchema = listQuerySchema(['name', 'owner']).extend({
  ownerType: contactOwnerTypeSchema.optional(),
  ownerId: z.uuid().optional(),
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
