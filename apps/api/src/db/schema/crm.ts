/**
 * CRM (README: Leads, Contacts, Follow-ups, Opportunities / Pipeline). Basic and easy; the fixed
 * lists (source, status, type, stage) live in the shared contract `packages/shared/src/crm/`.
 * Every table is a company table: `company_id` + index + RLS (migration 0008).
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { user } from './auth.js';
import { auditTimestamps, idColumn } from './columns.js';
import { companies } from './companies.js';
import { customers, suppliers } from './masters.js';

function crmColumns() {
  return {
    id: idColumn(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    ...auditTimestamps(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => user.id),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => user.id),
  };
}

export const leads = pgTable(
  'leads',
  {
    ...crmColumns(),
    personName: text('person_name').notNull(),
    companyName: text('company_name'),
    mobile: text('mobile'),
    email: text('email'),
    source: text('source').notNull(),
    status: text('status').notNull().default('NEW'),
    assignedTo: uuid('assigned_to').references(() => user.id),
    notes: text('notes'),
    /** Set when the lead was converted; the customer created from it. */
    convertedCustomerId: uuid('converted_customer_id').references(() => customers.id),
  },
  (t) => [
    index('leads_company_status_idx').on(t.companyId, t.status),
    index('leads_assigned_to_idx').on(t.assignedTo),
    index('leads_person_name_trgm_idx').using('gin', t.personName.op('gin_trgm_ops')),
    index('leads_company_name_trgm_idx').using('gin', t.companyName.op('gin_trgm_ops')),
    index('leads_mobile_trgm_idx').using('gin', t.mobile.op('gin_trgm_ops')),
    check(
      'leads_source_ck',
      sql`${t.source} in ('WALK_IN', 'PHONE', 'WEBSITE', 'REFERRAL', 'SOCIAL_MEDIA', 'OTHER')`,
    ),
    check(
      'leads_status_ck',
      sql`${t.status} in ('NEW', 'CONTACTED', 'QUALIFIED', 'LOST', 'CONVERTED')`,
    ),
    check(
      'leads_converted_ck',
      sql`(${t.status} = 'CONVERTED') = (${t.convertedCustomerId} is not null)`,
    ),
  ],
);

/**
 * A contact person of exactly ONE owner: a customer, a supplier or a lead (owner, 2026-12-20:
 * people are typed once, inside the owner's own form; converting a lead moves its people to the
 * new customer). At most one primary per customer and per supplier; a lead's own person is its
 * main person, so a lead's contact persons are never primary.
 */
export const contacts = pgTable(
  'contacts',
  {
    ...crmColumns(),
    customerId: uuid('customer_id').references(() => customers.id),
    supplierId: uuid('supplier_id').references(() => suppliers.id),
    leadId: uuid('lead_id').references(() => leads.id),
    name: text('name').notNull(),
    designation: text('designation'),
    mobile: text('mobile'),
    email: text('email'),
    isPrimary: boolean('is_primary').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
  },
  (t) => [
    index('contacts_company_customer_idx').on(t.companyId, t.customerId),
    index('contacts_company_supplier_idx').on(t.companyId, t.supplierId),
    index('contacts_company_lead_idx').on(t.companyId, t.leadId),
    index('contacts_name_trgm_idx').using('gin', t.name.op('gin_trgm_ops')),
    check(
      'contacts_one_owner_ck',
      sql`num_nonnulls(${t.customerId}, ${t.supplierId}, ${t.leadId}) = 1`,
    ),
    check('contacts_lead_not_primary_ck', sql`${t.leadId} is null or not ${t.isPrimary}`),
    // At most one primary contact per customer / per supplier (NULL owners never clash).
    uniqueIndex('contacts_one_primary_uq')
      .on(t.customerId)
      .where(sql`${t.isPrimary}`),
    uniqueIndex('contacts_supplier_one_primary_uq')
      .on(t.supplierId)
      .where(sql`${t.isPrimary}`),
  ],
);

export const followUps = pgTable(
  'follow_ups',
  {
    ...crmColumns(),
    type: text('type').notNull(),
    leadId: uuid('lead_id').references(() => leads.id),
    customerId: uuid('customer_id').references(() => customers.id),
    dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
    assignedTo: uuid('assigned_to')
      .notNull()
      .references(() => user.id),
    notes: text('notes'),
    status: text('status').notNull().default('PLANNED'),
    outcome: text('outcome'),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (t) => [
    index('follow_ups_company_due_idx').on(t.companyId, t.dueAt),
    index('follow_ups_assigned_status_idx').on(t.assignedTo, t.status),
    index('follow_ups_lead_idx').on(t.leadId),
    index('follow_ups_customer_idx').on(t.customerId),
    check(
      'follow_ups_type_ck',
      sql`${t.type} in ('CALL', 'MEETING', 'EMAIL', 'WHATSAPP', 'VISIT')`,
    ),
    check('follow_ups_status_ck', sql`${t.status} in ('PLANNED', 'DONE', 'CANCELLED')`),
    check('follow_ups_one_party_ck', sql`(${t.leadId} is null) <> (${t.customerId} is null)`),
  ],
);

export const opportunities = pgTable(
  'opportunities',
  {
    ...crmColumns(),
    title: text('title').notNull(),
    leadId: uuid('lead_id').references(() => leads.id),
    customerId: uuid('customer_id').references(() => customers.id),
    stage: text('stage').notNull().default('NEW'),
    expectedValue: numeric('expected_value', { precision: 15, scale: 2 }).notNull().default('0'),
    expectedCloseDate: date('expected_close_date'),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => user.id),
    notes: text('notes'),
    closedAt: timestamp('closed_at', { withTimezone: true }),
  },
  (t) => [
    index('opportunities_company_stage_idx').on(t.companyId, t.stage),
    index('opportunities_owner_idx').on(t.ownerId),
    index('opportunities_lead_idx').on(t.leadId),
    index('opportunities_customer_idx').on(t.customerId),
    index('opportunities_title_trgm_idx').using('gin', t.title.op('gin_trgm_ops')),
    check(
      'opportunities_stage_ck',
      sql`${t.stage} in ('NEW', 'PROPOSAL', 'NEGOTIATION', 'WON', 'LOST')`,
    ),
    check('opportunities_one_party_ck', sql`(${t.leadId} is null) <> (${t.customerId} is null)`),
    check('opportunities_value_ck', sql`${t.expectedValue} >= 0`),
  ],
);
