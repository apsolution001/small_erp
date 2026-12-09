/**
 * The tenant root: one row per organization using the app. Every business table points here with
 * `company_id` (multi-tenant-rules skill); this table itself has no `company_id`.
 */
import { pgTable, text } from 'drizzle-orm/pg-core';
import { auditTimestamps, idColumn } from './columns.js';

export const companies = pgTable('companies', {
  id: idColumn(),
  name: text('name').notNull(),
  // Company settings screen (all optional; GSTIN / PAN / pincode formats checked by the API).
  gstin: text('gstin'),
  pan: text('pan'),
  address: text('address'),
  city: text('city'),
  stateCode: text('state_code'),
  pincode: text('pincode'),
  phone: text('phone'),
  email: text('email'),
  ...auditTimestamps(),
});
