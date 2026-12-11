/**
 * Masters (README: Company, Customer, Supplier, Item, UOM, Warehouse, Payment Terms).
 *
 * The UOM table is the reference every master copies:
 * - `company_id` NOT NULL + index, RLS policy in a migration (multi-tenant-rules skill);
 * - the code is unique per company regardless of case (`lower(code)` unique index; the shared
 *   schema also upper-cases it);
 * - every searched column has a trigram GIN index (list search uses ILIKE '%q%');
 * - `is_active`: inactive = "do not use for new work"; never deleted once used;
 * - `created_by` / `updated_by` point to the user; the full history is in `audit_log`.
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  numeric,
  pgTable,
  smallint,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { user } from './auth.js';
import { auditTimestamps, idColumn } from './columns.js';
import { companies } from './companies.js';

export const uoms = pgTable(
  'uoms',
  {
    id: idColumn(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    decimals: smallint('decimals').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    ...auditTimestamps(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => user.id),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => user.id),
  },
  (t) => [
    index('uoms_company_id_idx').on(t.companyId),
    uniqueIndex('uoms_company_code_uq').on(t.companyId, sql`lower(${t.code})`),
    index('uoms_code_trgm_idx').using('gin', t.code.op('gin_trgm_ops')),
    index('uoms_name_trgm_idx').using('gin', t.name.op('gin_trgm_ops')),
    check('uoms_decimals_ck', sql`${t.decimals} between 0 and 3`),
  ],
);

/** Shared columns of every master table: tenant, active flag, timestamps, who created/changed. */
function masterColumns() {
  return {
    id: idColumn(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    isActive: boolean('is_active').notNull().default(true),
    ...auditTimestamps(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => user.id),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => user.id),
  };
}

/** Payment terms ("Net 30" = 30 days). No code; the name is unique per company. */
export const paymentTerms = pgTable(
  'payment_terms',
  {
    ...masterColumns(),
    name: text('name').notNull(),
    days: smallint('days').notNull(),
  },
  (t) => [
    index('payment_terms_company_id_idx').on(t.companyId),
    uniqueIndex('payment_terms_company_name_uq').on(t.companyId, sql`lower(${t.name})`),
    index('payment_terms_name_trgm_idx').using('gin', t.name.op('gin_trgm_ops')),
    check('payment_terms_days_ck', sql`${t.days} between 0 and 365`),
  ],
);

/** Stock locations. Auto code `WH-0001`, editable. */
export const warehouses = pgTable(
  'warehouses',
  {
    ...masterColumns(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    address: text('address'),
  },
  (t) => [
    index('warehouses_company_id_idx').on(t.companyId),
    uniqueIndex('warehouses_company_code_uq').on(t.companyId, sql`lower(${t.code})`),
    index('warehouses_code_trgm_idx').using('gin', t.code.op('gin_trgm_ops')),
    index('warehouses_name_trgm_idx').using('gin', t.name.op('gin_trgm_ops')),
  ],
);

/** Customers. Auto code `CUST-0001`. Billing address + shipping address or "same as billing". */
export const customers = pgTable(
  'customers',
  {
    ...masterColumns(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    contactPerson: text('contact_person'),
    mobile: text('mobile'),
    email: text('email'),
    gstin: text('gstin'),
    billingAddress: text('billing_address'),
    billingCity: text('billing_city'),
    billingStateCode: text('billing_state_code').notNull(),
    billingPincode: text('billing_pincode'),
    shippingSameAsBilling: boolean('shipping_same_as_billing').notNull().default(true),
    shippingAddress: text('shipping_address'),
    shippingCity: text('shipping_city'),
    shippingStateCode: text('shipping_state_code'),
    shippingPincode: text('shipping_pincode'),
    paymentTermId: uuid('payment_term_id').references(() => paymentTerms.id),
  },
  (t) => [
    index('customers_company_id_idx').on(t.companyId),
    uniqueIndex('customers_company_code_uq').on(t.companyId, sql`lower(${t.code})`),
    index('customers_code_trgm_idx').using('gin', t.code.op('gin_trgm_ops')),
    index('customers_name_trgm_idx').using('gin', t.name.op('gin_trgm_ops')),
    index('customers_billing_city_trgm_idx').using('gin', t.billingCity.op('gin_trgm_ops')),
    index('customers_payment_term_id_idx').on(t.paymentTermId),
    check(
      'customers_shipping_ck',
      sql`${t.shippingSameAsBilling} or ${t.shippingStateCode} is not null`,
    ),
  ],
);

/** Suppliers. Auto code `SUPP-0001`. One address. */
export const suppliers = pgTable(
  'suppliers',
  {
    ...masterColumns(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    contactPerson: text('contact_person'),
    mobile: text('mobile'),
    email: text('email'),
    gstin: text('gstin'),
    address: text('address'),
    city: text('city'),
    stateCode: text('state_code').notNull(),
    pincode: text('pincode'),
    paymentTermId: uuid('payment_term_id').references(() => paymentTerms.id),
  },
  (t) => [
    index('suppliers_company_id_idx').on(t.companyId),
    uniqueIndex('suppliers_company_code_uq').on(t.companyId, sql`lower(${t.code})`),
    index('suppliers_code_trgm_idx').using('gin', t.code.op('gin_trgm_ops')),
    index('suppliers_name_trgm_idx').using('gin', t.name.op('gin_trgm_ops')),
    index('suppliers_city_trgm_idx').using('gin', t.city.op('gin_trgm_ops')),
    index('suppliers_payment_term_id_idx').on(t.paymentTermId),
  ],
);

/**
 * Items. Auto code `ITEM-0001`. Type is the fixed list RM / FG / SCRAP; HSN, GST rate, UOM and
 * prices live here. Money numeric(15,2), quantity numeric(15,3).
 */
export const items = pgTable(
  'items',
  {
    ...masterColumns(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    itemType: text('item_type').notNull(),
    uomId: uuid('uom_id')
      .notNull()
      .references(() => uoms.id),
    hsnCode: text('hsn_code'),
    gstRate: numeric('gst_rate', { precision: 5, scale: 2 }).notNull(),
    salePrice: numeric('sale_price', { precision: 15, scale: 2 }).notNull().default('0'),
    purchasePrice: numeric('purchase_price', { precision: 15, scale: 2 }).notNull().default('0'),
    reorderLevel: numeric('reorder_level', { precision: 15, scale: 3 }).notNull().default('0'),
    description: text('description'),
  },
  (t) => [
    index('items_company_id_idx').on(t.companyId),
    uniqueIndex('items_company_code_uq').on(t.companyId, sql`lower(${t.code})`),
    index('items_code_trgm_idx').using('gin', t.code.op('gin_trgm_ops')),
    index('items_name_trgm_idx').using('gin', t.name.op('gin_trgm_ops')),
    index('items_uom_id_idx').on(t.uomId),
    index('items_company_type_idx').on(t.companyId, t.itemType),
    check('items_item_type_ck', sql`${t.itemType} in ('RM', 'FG', 'SCRAP')`),
    check('items_gst_rate_ck', sql`${t.gstRate} in (0, 5, 12, 18, 28)`),
    check(
      'items_amounts_ck',
      sql`${t.salePrice} >= 0 and ${t.purchasePrice} >= 0 and ${t.reorderLevel} >= 0`,
    ),
  ],
);

/** Projects. Auto code `PRJ-0001`, editable. For tracking basic project delivery. */
export const projects = pgTable(
  'projects',
  {
    ...masterColumns(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    customerId: uuid('customer_id').references(() => customers.id),
    startDate: text('start_date'),
    targetEndDate: text('target_end_date'),
    actualEndDate: text('actual_end_date'),
    status: text('status').notNull(), // PLANNED / ACTIVE / ON_HOLD / COMPLETED / CANCELLED
    ownerUserId: uuid('owner_user_id').references(() => user.id),
    value: numeric('value', { precision: 15, scale: 2 }),
    description: text('description'),
  },
  (t) => [
    index('projects_company_id_idx').on(t.companyId),
    uniqueIndex('projects_company_code_uq').on(t.companyId, sql`lower(${t.code})`),
    index('projects_code_trgm_idx').using('gin', t.code.op('gin_trgm_ops')),
    index('projects_name_trgm_idx').using('gin', t.name.op('gin_trgm_ops')),
    index('projects_customer_id_idx').on(t.customerId),
    index('projects_owner_user_id_idx').on(t.ownerUserId),
    index('projects_status_idx').on(t.status),
    check('projects_status_ck', sql`${t.status} in ('PLANNED', 'ACTIVE', 'ON_HOLD', 'COMPLETED', 'CANCELLED')`),
    check('projects_dates_ck', sql`${t.startDate} <= ${t.targetEndDate} or ${t.targetEndDate} is null`),
  ],
);

/** Tasks within a project. Status OPEN / DONE. */
export const projectTasks = pgTable(
  'project_tasks',
  {
    id: idColumn(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    title: text('title').notNull(),
    assigneeUserId: uuid('assignee_user_id').references(() => user.id),
    dueDate: text('due_date'),
    status: text('status').notNull(), // OPEN / DONE
    ...auditTimestamps(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => user.id),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => user.id),
  },
  (t) => [
    index('project_tasks_project_id_idx').on(t.projectId),
    index('project_tasks_company_id_idx').on(t.companyId),
    index('project_tasks_assignee_user_id_idx').on(t.assigneeUserId),
    index('project_tasks_status_idx').on(t.status),
    check('project_tasks_status_ck', sql`${t.status} in ('OPEN', 'DONE')`),
  ],
);

/**
 * Document number prefixes per company and document type (`PPP-MMYY-NNNN`, document-numbering
 * skill). Defaults are created at sign-up; no two types in a company share a prefix.
 */
export const documentPrefixes = pgTable(
  'document_prefixes',
  {
    id: idColumn(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    documentType: text('document_type').notNull(),
    prefix: text('prefix').notNull(),
    ...auditTimestamps(),
    updatedBy: uuid('updated_by').references(() => user.id),
  },
  (t) => [
    uniqueIndex('document_prefixes_company_type_uq').on(t.companyId, t.documentType),
    uniqueIndex('document_prefixes_company_prefix_uq').on(t.companyId, t.prefix),
    check('document_prefixes_prefix_ck', sql`${t.prefix} ~ '^[A-Z]{3}$'`),
  ],
);
